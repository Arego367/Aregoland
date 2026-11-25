/**
 * Nest — P2P-Abgleich der Bereichs-Wahl (Aufgabe 577a, Schicht 1).
 *
 * Jedes Gerät kündigt seine eigene Bereichs-Wahl (pro Bereich eine der drei
 * Optionen) Ende-zu-Ende über den `device-sync.ts`-Kanal an. Dadurch kennt JEDES
 * verknüpfte Gerät die Wahl ALLER Geräte und kann daraus die Verteilung ableiten
 * (`nest-distribution.ts`) — OHNE Server-Liste (eiserne Regel). Gleiches Muster
 * wie `account-devices.ts`: pro Gerät ein Eintrag, Last-Write-Wins über
 * `updatedAt` (echter Änderungs-Zeitpunkt). Kein Selbst-Zertifizieren nötig — alle
 * verknüpften Geräte sind „derselbe Mensch" (Trust-Modell des Geräte-Syncs).
 *
 * Nur das besitzende Gerät schreibt seinen eigenen Eintrag; eingehende Einträge
 * für die eigene `deviceId` werden ignoriert (lokal ist autoritativ).
 *
 * Zusätzlich verdrahtet `initNestPlacementSync()` den zentralen Sende-Filter im
 * Geräte-Sync: für die Metadaten-Bereiche (Menschen + Alltag) hält die Wahl
 * `Nur dieses Gerät` (`only-this`) die Daten lokal — sie gehen dann nicht mehr auf
 * den Kanal (siehe `nest-distribution.nestGateAreaForEvent`).
 *
 * Since 3835m the rules are the core's: the gate is card 0's part `nestGate`
 * in the START module (`core/src/cards/app/nest_gate.rs`, CEO 3835g — it
 * answers from the first second, and an unreadable stored map holds people and
 * day back), the map with its last-write-wins, prune and forget card 10's
 * (`core/src/cards/cloud/nest_placements.rs`, cards module). This file is the
 * adapter: the identity, the roster, the cluster answer, the change event and
 * the sync engine's pot stay here.
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
import { registerSyncPot, syncUpsert, setPotEmitFilter, definePot } from "@/app/lib/sync-engine";
import { loadIdentity, readOwnClusterDevices } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import {
  type NestArea,
  type NestPlacement,
  type NestDevicePlacement,
  type NestPlacementMap,
} from "@/app/lib/nest/nest-types";
import { localKey } from "@/app/lib/local-store";
import { shouldAnnounceOwn } from "@/app/lib/announce-once";
import { actCard, queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

localKey("aregoland_nest_placements", { travels: "pot", pot: "nest_placement" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_NEST_PLACEMENT = definePot<NestDevicePlacement>("nest_placement");

/** Feuert bei jeder Wahl-Änderung — die Nest-Oberfläche (Schritt B) hört darauf. */
export const NEST_PLACEMENTS_CHANGED_EVENT = "aregoland-nest-placements-changed";

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPlacements: q });
const act = <T>(a: Record<string, unknown>): T => actCard<T>(CoreCard.Cloud, { nestPlacements: a });

function nowIso(): string {
  return new Date().toISOString();
}

function notifyChanged(): void {
  try {
    window.dispatchEvent(new Event(NEST_PLACEMENTS_CHANGED_EVENT));
  } catch {
    /* SSR/Tests */
  }
}

function ownDeviceId(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

// ── Lesen ──────────────────────────────────────────────────────────────────────

/** Die volle Karte aller bekannten Geräte-Wahlen. */
export function getNestPlacements(): NestPlacementMap {
  return JSON.parse(ask<string>({ q: "map" })) as NestPlacementMap;
}

/** Die Wahl DIESES Geräts für einen Bereich (Standard `all`). */
export function getOwnPlacement(area: NestArea): NestPlacement {
  return ask<NestPlacement>({ q: "own", self: ownDeviceId(), area });
}

/**
 * Alle dem Nest bekannten eigenen Geräte = die angekündigten Konto-Geräte
 * (`account-devices.ts`) plus dieses Gerät plus jeder Eintrag. Geräte ohne
 * eigenen Wahl-Eintrag gelten als Standard (`all` = Halter).
 */
export function getNestKnownDeviceIds(): string[] {
  return ask<string[]>({ q: "known", self: ownDeviceId(), roster: getAccountRoster().map((d) => d.deviceId) });
}

// ── Schreiben (eigener Eintrag) ──────────────────────────────────────────────────

/** Stellt sicher, dass für dieses Gerät ein (ggf. leerer = Standard) Eintrag existiert. */
function ensureSelf(): NestDevicePlacement | null {
  // Nichts abgelegt ⇒ nichts anzukuendigen (1409f) — the core answers null then.
  const text = act<string | null>({ op: "ensureSelf", self: ownDeviceId(), at: nowIso() });
  return text === null ? null : (JSON.parse(text) as NestDevicePlacement);
}

/**
 * Setzt die Wahl DIESES Geräts für einen Bereich, hebt den LWW-Zeitstempel auf
 * „jetzt" und kündigt den vollen eigenen Eintrag an die anderen Geräte an. No-op,
 * wenn die Wahl unverändert ist oder nicht abgelegt wurde (1409f).
 */
export function setOwnPlacement(area: NestArea, placement: NestPlacement): void {
  if (!act<boolean>({ op: "setOwn", self: ownDeviceId(), area, placement, at: nowIso() })) return;
  notifyChanged();
  announceSelf();
}

/** Kündigt den eigenen Wahl-Eintrag an alle verknüpften Geräte an. */
export function announceSelf(): void {
  const rec = ensureSelf();
  if (!rec) return;
  // 5289e: unchanged since this device last announced it — no outbox entry and
  // no wake-up of the siblings at every start (announce-once.ts).
  if (!shouldAnnounceOwn(POT_NEST_PLACEMENT, JSON.stringify(rec))) return;
  syncUpsert(POT_NEST_PLACEMENT, rec);
}

// ── Empfangsseite (fremde Einträge, LWW) ─────────────────────────────────────────

/** Übernimmt einen empfangenen Wahl-Eintrag per LWW. `true` bei Änderung. */
export function mergeRecord(record: NestDevicePlacement): boolean {
  // Der eigene Eintrag ist lokal autoritativ; ein kaputter Zeitstempel überschreibt nie.
  const changed = act<boolean>({ op: "merge", self: ownDeviceId(), record: JSON.stringify(record ?? null) });
  if (changed) notifyChanged();
  return changed;
}

/** Verwirft Wahl-Einträge von Geräten, die nicht mehr verknüpft sind (`read`: the vectors' stand-in). */
export async function pruneUnlinked(read: typeof readOwnClusterDevices = readOwnClusterDevices): Promise<void> {
  let snapshot;
  // Cluster-relativ (683a): nur der eigene Profil-Cluster zählt.
  try {
    snapshot = await read();
  } catch {
    return;
  }
  // 1131a: Nur eine Antwort, in der das EIGENE Gerät steht, taugt als Maßstab.
  // `unanswered` = Server nicht erreichbar (nichts wegwerfen, S10); `missing` =
  // die Antwort handelt nicht von diesem Gerät — sie darf die Nest-Wahl seiner
  // Geschwister nicht löschen.
  // 5200z: the measure is the core's (`prune` drops nothing unless `answer` is `listed`).
  if (act<boolean>({ op: "prune", self: ownDeviceId(), answer: snapshot.self, allowed: snapshot.devices.map((d) => d.deviceId) })) notifyChanged();
}

/**
 * 2958iv: drops the entry of a device this one replaced itself (a link gives it
 * a new identity). Never the own entry.
 */
export function forgetNestPlacement(deviceId: string): boolean {
  if (!act<boolean>({ op: "forget", self: ownDeviceId(), deviceId: typeof deviceId === "string" ? deviceId : "" })) return false;
  notifyChanged();
  return true;
}

// ── Sende-Filter (only-this hält Metadaten lokal) ────────────────────────────────

/**
 * Bleibt der Bestand dieses Topfs LOKAL? Ja, wenn er zu einem Metadaten-Bereich
 * (Menschen/Alltag) gehört und dieses Gerät für den Bereich `Nur dieses Gerät`
 * (`only-this`) gewählt hat — oder die gespeicherte Wahl nicht lesbar ist (CEO
 * 3835g: fail closed). Card 0 in the START module answers from the first second;
 * should it not answer at all, nothing leaves.
 */
export function nestPotSuppressed(pot: string): boolean {
  try {
    return queryCard<boolean>(CoreCard.App, { nestGate: { q: "suppressed", pot, self: ownDeviceId() } });
  } catch {
    return true;
  }
}

/** Transport-Gate: Einzel-Änderungen (`sync_change`) gedrückter Töpfe nicht senden. */
export function nestShouldSuppressEmit(event: DeviceSyncEvent): boolean {
  try {
    return queryCard<boolean>(CoreCard.App, { nestGate: { q: "suppressEmit", type: event.type, pot: (event as { pot?: unknown }).pot ?? "", self: ownDeviceId() } });
  } catch {
    return true;
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────────

let nestPlacementWired = false;

export function initNestPlacementSync(): void {
  if (nestPlacementWired) return;
  nestPlacementWired = true;

  // Zentrale Sende-Filter SOFORT setzen (Einzel-Änderungen am Transport,
  // Bestand in der Engine) — the start module's gate needs no wait.
  getDeviceSync().setNestEmitGate(nestShouldSuppressEmit);
  setPotEmitFilter(nestPotSuppressed);

  // The map itself is the cards module's: the pot, the announcement and the
  // prune follow once it stands.
  void whenCards().then(() => {
    registerSyncPot<NestDevicePlacement>({
      pot: POT_NEST_PLACEMENT,
      idOf: (r) => r.deviceId,
      updatedAtOf: (r) => r.updatedAt ?? "",
      // Eigener Eintrag ist lokal autoritativ; mergeRecord weist ihn ab.
      applyUpsert: (r) => mergeRecord(r),
      applyRemove: () => false, // Entfernen läuft über pruneUnlinked gegen die Registry
      readState: () => JSON.parse(ask<string>({ q: "values", self: ownDeviceId(), at: nowIso() })) as NestDevicePlacement[],
    });
    announceSelf();
    void pruneUnlinked();
  });
}
