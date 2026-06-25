/**
 * Nest — Verteilungs-Entscheidungen (Aufgabe 577a, Schicht 1).
 *
 * Das „Gehirn" der Nest-Verteilung: reine Funktionen, die aus den abgeglichenen
 * Geräte-Wahlen ableiten, was ein Gerät mit den Daten eines Bereichs tun soll —
 * halten oder nicht, an wen weiterschieben, ob nach dem Schieben lokal löschen.
 *
 * BEWUSST OHNE Seiteneffekte und OHNE Import von `device-sync`/localStorage —
 * damit das Modell eigenständig (Node) testbar ist (`tests/nest-distribution.smoke.mjs`).
 * Den abgeglichenen Zustand reicht der Aufrufer als {@link NestPlacementMap} herein
 * (Quelle: `nest-placement-sync.ts`).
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
  DEFAULT_NEST_PLACEMENT,
} from "@/app/lib/nest/nest-types";

/** Die Wahl eines Geräts für einen Bereich (Standard `all`, wenn nicht gesetzt). */
export function placementFor(
  map: NestPlacementMap,
  deviceId: string,
  area: NestArea,
): NestPlacement {
  return map[deviceId]?.placements?.[area] ?? DEFAULT_NEST_PLACEMENT;
}

/** Hält dieses Gerät die Daten des Bereichs dauerhaft lokal? `all` + `only-this` → ja. */
export function holdsLocally(placement: NestPlacement): boolean {
  return placement === "all" || placement === "only-this";
}

/** Sendet dieses Gerät neue Daten des Bereichs an andere raus? Nur `only-this` → nein. */
export function emits(placement: NestPlacement): boolean {
  return placement !== "only-this";
}

/** Schiebt dieses Gerät die Daten weg und löscht sie danach lokal? Nur `not-this` → ja. */
export function dropAfterPush(placement: NestPlacement): boolean {
  return placement === "not-this";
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
  return knownDeviceIds.filter((id) => placementFor(map, id, area) === "all");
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
  return holderDeviceIds(map, area, knownDeviceIds).filter((id) => id !== ownDeviceId);
}

/**
 * Sicher-Status eines Bereichs (klein, kein Lärm — siehe Deckblatt 577): auf wie
 * vielen Geräten die Daten dauerhaft liegen (= Halter-Geräte). `anyHolder` ist die
 * Sicherheits-Schwelle: liegt kein einziges Gerät auf `all`, ist nichts dauerhaft
 * gesichert (z.B. alle auf `only-this`/`not-this`) — die UI warnt dann.
 *
 * Hinweis: Die „M Wolken"-Zahl und das grüne „im Gleichstand" (alle Halter haben
 * den aktuellen Stand wirklich bekommen) sind Laufzeit-/Wolke-Wissen und kommen in
 * Schritt B (UI) bzw. dem Byte-Transport dazu — hier nur die Halter-Zahl aus der Wahl.
 */
export function areaSafety(
  map: NestPlacementMap,
  area: NestArea,
  knownDeviceIds: readonly string[],
): { holderCount: number; anyHolder: boolean } {
  const holders = holderDeviceIds(map, area, knownDeviceIds);
  return { holderCount: holders.length, anyHolder: holders.length > 0 };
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
  const placement = placementFor(map, ownDeviceId, area);
  return {
    area,
    placement,
    hold: holdsLocally(placement),
    emit: emits(placement),
    drop: dropAfterPush(placement),
    targets: pushTargets(map, area, ownDeviceId, knownDeviceIds),
  };
}

/**
 * Gate-Zuordnung Event-Typ → Bereich für den zentralen Sende-Filter in
 * `device-sync.broadcast()`. NUR die Metadaten-Bereiche (Menschen + Alltag), deren
 * Daten ohnehin schon über den Geräte-Sync fließen — für sie wirkt `only-this`
 * (nicht senden) und `all`/`not-this` (senden) mit EINEM Hook, ohne neuen
 * Transport. Die Byte-Bereiche (Fotos/Videos/Dokumente, `cloud_*`) sind hier
 * bewusst NICHT erfasst: ihr Wegschieben/Halten braucht den eigenen P2P-
 * Byte-Transport (Folge-Schritt) und wird dort durchgesetzt.
 *
 * Rein die DATEN-Events werden zugeordnet — Voll-Snapshots (`*_snapshot`) ebenso
 * (sonst würde ein `only-this`-Gerät auf eine Snapshot-Anfrage seinen Bestand doch
 * herausgeben). Koordinations-Signale ohne gespeicherten Inhalt (`call_handled`,
 * `request_snapshot`) bleiben ungated.
 */
export function nestGateAreaForEvent(eventType: string): NestArea | null {
  // Menschen = Chats + Kontakte + Anrufe (eine Einheit).
  if (
    eventType === "contact_add" ||
    eventType === "contact_remove" ||
    eventType === "contact_block" ||
    eventType === "contact_unblock" ||
    eventType === "snapshot" || // Kontakt-Voll-Snapshot (ohne `_snapshot`-Suffix)
    eventType === "chat_message_mirror" ||
    eventType === "chat_messages_snapshot"
  ) {
    return "people";
  }
  // Alltag = Kalender.
  if (eventType.startsWith("calendar_")) {
    return "day";
  }
  return null;
}
