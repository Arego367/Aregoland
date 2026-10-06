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
  DEFAULT_NEST_PLACEMENT,
} from "@/app/lib/nest/nest-types";
import {
  placementFor,
  nestGateAreaForPot,
} from "@/app/lib/nest/nest-distribution";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const PLACEMENTS_KEY = localKey("aregoland_nest_placements", { travels: "pot", pot: "nest_placement" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_NEST_PLACEMENT = definePot<NestDevicePlacement>("nest_placement");

/** Feuert bei jeder Wahl-Änderung — die Nest-Oberfläche (Schritt B) hört darauf. */
export const NEST_PLACEMENTS_CHANGED_EVENT = "aregoland-nest-placements-changed";

function nowIso(): string {
  return new Date().toISOString();
}

function loadMap(): NestPlacementMap {
  try {
    // Ueber `readLocal` (1409n) — dieselbe Sicht wie `readState` im Verteiler.
    const parsed = JSON.parse(readLocal(PLACEMENTS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as NestPlacementMap) : {};
  } catch {
    return {};
  }
}

/** Ablegen — `false` heisst, die Wahl liegt NICHT so da (1409f). */
function saveMap(map: NestPlacementMap): boolean {
  return writeLocal(PLACEMENTS_KEY, JSON.stringify(map));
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
  return loadMap();
}

/** Die Wahl DIESES Geräts für einen Bereich (Standard `all`). */
export function getOwnPlacement(area: NestArea): NestPlacement {
  const self = ownDeviceId();
  if (!self) return DEFAULT_NEST_PLACEMENT;
  return placementFor(loadMap(), self, area);
}

/**
 * Alle dem Nest bekannten eigenen Geräte = die angekündigten Konto-Geräte
 * (`account-devices.ts`) plus dieses Gerät. Geräte ohne eigenen Wahl-Eintrag
 * gelten als Standard (`all` = Halter). Quelle für die Halter-/Ziel-Berechnung der
 * Verteilungs-Funktionen.
 */
export function getNestKnownDeviceIds(): string[] {
  const ids = new Set<string>();
  for (const d of getAccountRoster()) ids.add(d.deviceId);
  const self = ownDeviceId();
  if (self) ids.add(self);
  for (const id of Object.keys(loadMap())) ids.add(id);
  return [...ids];
}

// ── Schreiben (eigener Eintrag) ──────────────────────────────────────────────────

/** Stellt sicher, dass für dieses Gerät ein (ggf. leerer = Standard) Eintrag existiert. */
function ensureSelf(): NestDevicePlacement | null {
  const self = ownDeviceId();
  if (!self) return null;
  const map = loadMap();
  let rec = map[self];
  if (!rec) {
    rec = { deviceId: self, placements: {}, updatedAt: nowIso() };
    map[self] = rec;
    // Nichts abgelegt ⇒ nichts anzukuendigen (1409f): sonst reist ein
    // Standard-Eintrag hinaus, den dieses Geraet nach dem naechsten Start nicht
    // mehr hat — und die Wahl der anderen richtete sich nach einem Phantom.
    if (!saveMap(map)) return null;
  }
  return rec;
}

/**
 * Setzt die Wahl DIESES Geräts für einen Bereich, hebt den LWW-Zeitstempel auf
 * „jetzt" und kündigt den vollen eigenen Eintrag an die anderen Geräte an. No-op,
 * wenn die Wahl unverändert ist.
 */
export function setOwnPlacement(area: NestArea, placement: NestPlacement): void {
  const self = ownDeviceId();
  if (!self) return;
  const map = loadMap();
  const current = map[self] ?? { deviceId: self, placements: {}, updatedAt: nowIso() };
  if ((current.placements[area] ?? DEFAULT_NEST_PLACEMENT) === placement) return;
  const next: NestDevicePlacement = {
    deviceId: self,
    placements: { ...current.placements, [area]: placement },
    updatedAt: nowIso(),
  };
  map[self] = next;
  // Erst ablegen, dann melden und ankuendigen (1409f).
  if (!saveMap(map)) return;
  notifyChanged();
  announceSelf();
}

/** Kündigt den eigenen Wahl-Eintrag an alle verknüpften Geräte an. */
export function announceSelf(): void {
  const rec = ensureSelf();
  if (!rec) return;
  syncUpsert(POT_NEST_PLACEMENT, rec);
}

// ── Empfangsseite (fremde Einträge, LWW) ─────────────────────────────────────────

/** Übernimmt einen empfangenen Wahl-Eintrag per LWW. `true` bei Änderung. */
function mergeRecord(record: NestDevicePlacement): boolean {
  if (!record || !record.deviceId || !record.updatedAt || typeof record.placements !== "object") {
    return false;
  }
  // Eigenen Eintrag nie von außen überschreiben — lokal ist autoritativ.
  if (record.deviceId === ownDeviceId()) return false;
  // Kaputter/ungültiger Zeitstempel → verwerfen (NaN-Vergleich würde sonst den
  // `>=`-Guard umgehen und einen gültigen Stand überschreiben).
  const incoming = Date.parse(record.updatedAt);
  if (!Number.isFinite(incoming)) return false;
  const map = loadMap();
  const existing = map[record.deviceId];
  if (existing) {
    const prev = Date.parse(existing.updatedAt);
    if (Number.isFinite(prev) && prev >= incoming) return false;
  }
  map[record.deviceId] = {
    deviceId: record.deviceId,
    placements: record.placements,
    updatedAt: record.updatedAt,
  };
  if (!saveMap(map)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notifyChanged();
  return true;
}

/** Verwirft Wahl-Einträge von Geräten, die nicht mehr verknüpft sind. */
async function pruneUnlinked(): Promise<void> {
  let snapshot;
  // Cluster-relativ (683a): nur der eigene Profil-Cluster zählt.
  try {
    snapshot = await readOwnClusterDevices();
  } catch {
    return;
  }
  // 1131a: Nur eine Antwort, in der das EIGENE Gerät steht, taugt als Maßstab.
  // `unanswered` = Server nicht erreichbar (nichts wegwerfen, S10); `missing` =
  // die Antwort handelt nicht von diesem Gerät — sie darf die Nest-Wahl seiner
  // Geschwister nicht löschen.
  if (snapshot.self !== 'listed') return;
  const allowed = new Set(snapshot.devices.map((d) => d.deviceId));
  const self = ownDeviceId();
  if (self) allowed.add(self);
  const map = loadMap();
  let changed = false;
  for (const deviceId of Object.keys(map)) {
    if (!allowed.has(deviceId)) {
      delete map[deviceId];
      changed = true;
    }
  }
  if (changed) {
    saveMap(map);
    notifyChanged();
  }
}

/**
 * 2958iv: drops the entry of a device this one replaced itself (a link gives it
 * a new identity). Never the own entry.
 */
export function forgetNestPlacement(deviceId: string): boolean {
  if (!deviceId || deviceId === ownDeviceId()) return false;
  const map = loadMap();
  if (!(deviceId in map)) return false;
  delete map[deviceId];
  if (!saveMap(map)) return false;
  notifyChanged();
  return true;
}

// ── Sende-Filter (only-this hält Metadaten lokal) ────────────────────────────────

/**
 * Bleibt der Bestand dieses Topfs LOKAL? Ja, wenn er zu einem Metadaten-Bereich
 * (Menschen/Alltag) gehört und dieses Gerät für den Bereich `Nur dieses Gerät`
 * (`only-this`) gewählt hat. Standard (`all`)/`not-this` → senden (false).
 */
function nestPotSuppressed(pot: string): boolean {
  const area = nestGateAreaForPot(pot);
  if (!area) return false;
  return getOwnPlacement(area) === "only-this";
}

/** Transport-Gate: Einzel-Änderungen (`sync_change`) gedrückter Töpfe nicht senden. */
function nestShouldSuppressEmit(event: DeviceSyncEvent): boolean {
  return event.type === "sync_change" && nestPotSuppressed(event.pot);
}

// ── Init ─────────────────────────────────────────────────────────────────────────

let nestPlacementWired = false;

export function initNestPlacementSync(): void {
  if (nestPlacementWired) return;
  nestPlacementWired = true;

  registerSyncPot<NestDevicePlacement>({
    pot: POT_NEST_PLACEMENT,
    idOf: (r) => r.deviceId,
    updatedAtOf: (r) => r.updatedAt ?? "",
    // Eigener Eintrag ist lokal autoritativ; mergeRecord weist ihn ab.
    applyUpsert: (r) => mergeRecord(r),
    applyRemove: () => false, // Entfernen läuft über pruneUnlinked gegen die Registry
    readState: () => {
      ensureSelf();
      return Object.values(loadMap());
    },
  });

  // Zentrale Sende-Filter setzen (Einzel-Änderungen am Transport, Bestand in der
  // Engine), dann eigenen Eintrag ankündigen + altes wegräumen.
  getDeviceSync().setNestEmitGate(nestShouldSuppressEmit);
  setPotEmitFilter(nestPotSuppressed);
  announceSelf();
  void pruneUnlinked();
}
