/**
 * Kreis-Zuordnung von Gruppen — Chokepoint + Geräte-Sync (Modell A: rein
 * persönliche Zuordnung, kein geteiltes Objekt; die Gruppe selbst bleibt
 * unangetastet, siehe menschen-group-members.ts).
 *
 * Speicher: `aregoland_group_circles` (Record<groupId, CircleId>) + LWW-Stempel
 * `aregoland_group_circles_at`; Topf `group_circle` am Daten-Verteiler —
 * gleiche Mechanik wie die Kontakt-Zuordnung (contact-categories.ts), rein P2P
 * zwischen den eigenen Geräten, kein Server.
 */

import { registerSyncPot, syncUpsert, syncRemove } from "@/app/lib/sync-engine";
import { CIRCLE_IDS, type CircleId } from "@/app/lib/contact-categories";

const GROUP_CIRCLES_KEY = "aregoland_group_circles";
const GROUP_CIRCLES_AT_KEY = "aregoland_group_circles_at";
const POT_GROUP_CIRCLE = "group_circle";

/** DOM-Event nach jeder Änderung (lokal wie ferngesynct) — UI lädt neu. */
export const GROUP_CIRCLES_EVENT = "aregoland-group-circles-changed";

/** Wire-Form eines Topf-Eintrags (eine Gruppe = ein Eintrag). */
interface GroupCircleEntry {
  groupId: string;
  circle: CircleId;
  updatedAt: string;
}

function readMap(): Record<string, CircleId> {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_CIRCLES_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, CircleId>): void {
  try { localStorage.setItem(GROUP_CIRCLES_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

function readStamps(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUP_CIRCLES_AT_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeStamps(stamps: Record<string, string>): void {
  try { localStorage.setItem(GROUP_CIRCLES_AT_KEY, JSON.stringify(stamps)); } catch { /* Quota */ }
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GROUP_CIRCLES_EVENT)); } catch { /* noop */ }
}

/** Kompletter Zuordnungs-Stand (groupId → Kreis). Ohne Eintrag = ohne Kreis. */
export function loadGroupCircles(): Record<string, CircleId> {
  return readMap();
}

export function getGroupCircle(groupId: string): CircleId | null {
  return readMap()[groupId] ?? null;
}

/** Gruppe einem Kreis zuordnen, stempeln + auf die eigenen Geräte verteilen. */
export function setGroupCircle(groupId: string, circle: CircleId): void {
  if (!groupId || !CIRCLE_IDS.includes(circle)) return;
  const map = readMap();
  map[groupId] = circle;
  writeMap(map);
  const updatedAt = new Date().toISOString();
  const stamps = readStamps();
  stamps[groupId] = updatedAt;
  writeStamps(stamps);
  const entry: GroupCircleEntry = { groupId, circle, updatedAt };
  syncUpsert(POT_GROUP_CIRCLE, entry);
  notify();
}

/** Zuordnung entfernen (Gruppe ohne Kreis) + Löschung auf die eigenen Geräte verteilen. */
export function removeGroupCircle(groupId: string): void {
  if (!removeLocal(groupId)) return;
  syncRemove(POT_GROUP_CIRCLE, groupId);
  notify();
}

/** Geräte-lokales Aufräumen — ohne Re-Broadcast. */
export function removeGroupCircleLocal(groupId: string): void {
  if (removeLocal(groupId)) notify();
}

function removeLocal(groupId: string): boolean {
  const map = readMap();
  const stamps = readStamps();
  if (!(groupId in map) && !(groupId in stamps)) return false;
  delete map[groupId];
  delete stamps[groupId];
  writeMap(map);
  writeStamps(stamps);
  return true;
}

// ── Empfangsseite (LWW, kein Re-Broadcast) ───────────────────────────────────

/**
 * Fern-Stand übernehmen — gleiche LWW-Regeln wie die Kontakt-Zuordnung:
 * Bestand ohne Stempel zählt als epoch; existiert lokal GAR nichts, wird auch
 * ein ungestempelter Fern-Stand übernommen (Backfill). True = übernommen.
 */
export function applyIncomingGroupCircle(entry: {
  groupId?: unknown;
  circle?: unknown;
  updatedAt?: unknown;
}): boolean {
  if (!entry || typeof entry.groupId !== "string" || !entry.groupId) return false;
  if (typeof entry.circle !== "string" || !CIRCLE_IDS.includes(entry.circle as CircleId)) return false;
  const updatedAt = typeof entry.updatedAt === "string" ? entry.updatedAt : "";
  const map = readMap();
  const stamps = readStamps();
  const hasLocal = entry.groupId in map || entry.groupId in stamps;
  const localAt = Date.parse(stamps[entry.groupId] ?? "") || 0;
  const remoteAt = Date.parse(updatedAt) || 0;
  if (hasLocal && localAt >= remoteAt) return false;
  map[entry.groupId] = entry.circle as CircleId;
  writeMap(map);
  if (updatedAt) {
    stamps[entry.groupId] = updatedAt;
    writeStamps(stamps);
  }
  notify();
  return true;
}

// ── Registrierung am Daten-Verteiler ─────────────────────────────────────────

let wired = false;

export function initGroupCirclesSync(): void {
  if (wired) return;
  wired = true;

  registerSyncPot<GroupCircleEntry>({
    pot: POT_GROUP_CIRCLE,
    idOf: (e) => e.groupId,
    updatedAtOf: (e) => e.updatedAt ?? "",
    applyUpsert: (entry) => applyIncomingGroupCircle(entry),
    applyRemove(id) {
      if (!removeLocal(id)) return false;
      notify();
      return true;
    },
    readState() {
      const map = readMap();
      const stamps = readStamps();
      return Object.keys(map).map((groupId) => ({
        groupId,
        circle: map[groupId],
        updatedAt: stamps[groupId] ?? "",
      }));
    },
  });
}
