/**
 * Konto-Geräte-Liste — Multi-Device Phase 1 (Aufgabe 506).
 *
 * Jedes Gerät eines Kontos kündigt sich selbst (deviceId + Public-Key +
 * Hauptgerät-Marker) Ende-zu-Ende über den `device-sync.ts`-Kanal an. Dadurch
 * kennt JEDES verknüpfte Gerät die volle Liste ALLER Konto-Geräte — ohne dass der
 * Server eine solche Liste führt (EISERNE REGEL: Server speichert nichts; der
 * Abgleich läuft über denselben EUDI-Hash-abgeleiteten, server-blinden Kanal wie
 * das eigene Profil).
 *
 * Warum nicht die Server-Geräte-Liste (`listLinkedDevices`)? Die liefert nicht den
 * Public-Key JEDES Geräts — den brauchen aber die späteren Phasen: die Liste wird
 * signiert an die Kontakte geteilt (Phase 2, {@link contact-device-rosters}), damit
 * ein Anruf/Chat ALLE Geräte des Kontakts erreicht und pro Gerät E2E verschlüsselt
 * werden kann (Phase 3/4, ECDH mit dem jeweiligen Geräte-Public-Key).
 *
 * Konfliktauflösung: Last-Write-Wins über `device.updatedAt` (echter Änderungs-
 * Zeitpunkt des jeweiligen Geräts, nicht Abgleich-Zeitpunkt). Selbst-Zertifizierung:
 * ein empfangener Eintrag wird nur übernommen, wenn `deviceId` der Fingerabdruck von
 * `publicKeyJwk` ist — so kann kein Gerät einen fremden Eintrag fälschen.
 *
 * Auslöser für „Liste hat sich geändert": Event `aregoland-account-devices-updated`
 * — daran hängt Phase 2 das Neu-Teilen an die Kontakte.
 */

import { getDeviceSync, type DeviceSyncEvent, type AccountDevice } from "@/app/lib/device-sync";
import { loadIdentity, listOwnClusterDevices } from "@/app/auth/identity";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";

export type { AccountDevice };

const ROSTER_KEY = "aregoland_account_devices";
/** Versions-Zeitstempel der eigenen Liste fürs Teilen an Kontakte (Phase 2, LWW). */
const SHARE_AT_KEY = "aregoland_account_devices_share_at";

/** Event, das bei jeder Listen-Änderung feuert (Phase 2 hört darauf zum Neu-Teilen). */
export const ACCOUNT_DEVICES_UPDATED_EVENT = "aregoland-account-devices-updated";

type RosterMap = Record<string, AccountDevice>;

function nowIso(): string {
  return new Date().toISOString();
}

function loadRoster(): RosterMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROSTER_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as RosterMap) : {};
  } catch {
    return {};
  }
}

function saveRoster(map: RosterMap): void {
  try { localStorage.setItem(ROSTER_KEY, JSON.stringify(map)); } catch { /* Quota */ }
}

/** Die volle Konto-Geräte-Liste (alle eigenen Geräte). */
export function getAccountRoster(): AccountDevice[] {
  return Object.values(loadRoster());
}

/**
 * Versions-Zeitstempel der eigenen Liste — Grundlage für die LWW-Auflösung beim
 * Teilen an Kontakte (Phase 2) und fürs Zwischenspeichern der Signatur. Wird bei
 * jeder echten Listen-Änderung über {@link bumpShareUpdatedAt} angehoben. Fehlt er,
 * wird er einmalig auf „jetzt" gesetzt, damit der erste Versand greift.
 */
export function getShareUpdatedAt(): string {
  let ts = localStorage.getItem(SHARE_AT_KEY);
  if (!ts) { ts = nowIso(); try { localStorage.setItem(SHARE_AT_KEY, ts); } catch { /* Quota */ } }
  return ts;
}

function bumpShareUpdatedAt(): void {
  try { localStorage.setItem(SHARE_AT_KEY, nowIso()); } catch { /* Quota */ }
}

/** Meldet eine Listen-Änderung (hebt den Teilen-Versionsstempel + feuert das Event). */
function notifyRosterChanged(): void {
  bumpShareUpdatedAt();
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
}

/** Baut den Selbst-Eintrag aus der lokalen Identität. */
function buildSelfDevice(updatedAt: string): AccountDevice | null {
  const id = loadIdentity();
  if (!id || !id.deviceId || !id.publicKeyJwk) return null;
  return {
    deviceId: id.deviceId,
    publicKeyJwk: id.publicKeyJwk,
    isMain: id.isMainDevice === true,
    updatedAt,
  };
}

/** Nur das fachlich Relevante vergleichen — `updatedAt` ist nur der LWW-Stempel. */
function sameDeviceContent(a: AccountDevice | undefined, b: AccountDevice): boolean {
  if (!a) return false;
  return a.deviceId === b.deviceId
    && a.isMain === b.isMain
    && JSON.stringify(a.publicKeyJwk) === JSON.stringify(b.publicKeyJwk);
}

/**
 * Stellt sicher, dass der eigene Geräte-Eintrag in der Liste steht. Ändert sich
 * der Inhalt (Public-Key, Hauptgerät-Marker) gegenüber dem gespeicherten Stand —
 * oder fehlt der Eintrag —, wird `updatedAt` auf „jetzt" gehoben; sonst bleibt der
 * stabile Stand erhalten (kein unnötiges Neu-Teilen bei jedem App-Start). Gibt den
 * aktuellen Selbst-Eintrag zurück (oder null ohne Identität).
 */
function ensureSelf(): AccountDevice | null {
  const map = loadRoster();
  const base = buildSelfDevice(nowIso());
  if (!base) return null;
  const existing = map[base.deviceId];
  if (sameDeviceContent(existing, base)) return existing;
  // Inhalt geändert oder Eintrag fehlt → mit „jetzt"-Stempel (base) übernehmen.
  map[base.deviceId] = base;
  saveRoster(map);
  notifyRosterChanged();
  return base;
}

/**
 * Übernimmt einen empfangenen Geräte-Eintrag per LWW. Selbst-zertifizierend:
 * akzeptiert nur, wenn `deviceId` der Fingerabdruck von `publicKeyJwk` ist. Gibt
 * `true` zurück, wenn die Liste sich geändert hat.
 */
async function mergeDevice(device: AccountDevice): Promise<boolean> {
  if (!device || !device.deviceId || !device.publicKeyJwk || !device.updatedAt) return false;
  let fingerprint: string;
  try { fingerprint = await deriveDeviceIdFromJwk(device.publicKeyJwk); } catch { return false; }
  if (fingerprint !== device.deviceId) return false; // gefälschter/ungültiger Eintrag

  const map = loadRoster();
  const existing = map[device.deviceId];
  if (existing && Date.parse(existing.updatedAt) >= Date.parse(device.updatedAt)) return false;
  map[device.deviceId] = {
    deviceId: device.deviceId,
    publicKeyJwk: device.publicKeyJwk,
    isMain: device.isMain === true,
    updatedAt: device.updatedAt,
  };
  saveRoster(map);
  notifyRosterChanged();
  return true;
}

/** Verwirft Listen-Einträge, die unter dem EUDI-Hash nicht mehr verknüpft sind. */
async function pruneUnlinked(): Promise<void> {
  let linked;
  // Cluster-relativ (683a): nur der eigene Profil-Cluster zählt — ein
  // abgespaltenes Profil behält nicht die Haupt-Cluster-Geräte in der Liste.
  try { linked = await listOwnClusterDevices(); } catch { return; }
  if (!linked.length) return; // Server nicht erreichbar → nichts wegwerfen
  const allowed = new Set(linked.map((d) => d.deviceId));
  const self = loadIdentity()?.deviceId;
  if (self) allowed.add(self); // sich selbst nie verwerfen
  const map = loadRoster();
  let changed = false;
  for (const deviceId of Object.keys(map)) {
    if (!allowed.has(deviceId)) { delete map[deviceId]; changed = true; }
  }
  if (changed) { saveRoster(map); notifyRosterChanged(); }
}

/** Kündigt den eigenen Geräte-Eintrag an alle verknüpften Geräte an. */
export function announceSelfDevice(): void {
  const self = ensureSelf();
  if (!self) return;
  getDeviceSync()
    .broadcast({ type: "account_device_announce", device: self, ts: nowIso() })
    .catch(() => {});
}

/** Löscht die lokale Konto-Geräte-Liste — beim vollständigen Account-Reset. */
export function deleteAccountDevices(): void {
  localStorage.removeItem(ROSTER_KEY);
  localStorage.removeItem(SHARE_AT_KEY);
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ──────────

let accountDevicesWired = false;

export function initAccountDevices(): void {
  if (accountDevicesWired) return;
  accountDevicesWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "account_device_announce": {
        void mergeDevice(event.device);
        break;
      }
      case "account_devices_snapshot": {
        void Promise.all(event.devices.map((d) => mergeDevice(d)));
        break;
      }
      case "request_snapshot": {
        // Eigene Sicht (inkl. Selbst-Eintrag) an das anfragende Gerät schicken.
        ensureSelf();
        const devices = getAccountRoster();
        if (devices.length) {
          sync.broadcast({ type: "account_devices_snapshot", devices, ts: nowIso() }).catch(() => {});
        }
        break;
      }
    }
  });

  // Eigenen Eintrag sicherstellen + ankündigen, danach veraltete Geräte prüfen.
  announceSelfDevice();
  void pruneUnlinked();
}
