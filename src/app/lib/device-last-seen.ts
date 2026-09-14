/**
 * „Zuletzt gesehen" — rein LOKALES Merkbuch (Aufgabe 941).
 *
 * Hält fest, wann DIESES Gerät ein anderes Gerät zuletzt LIVE gesehen hat —
 * eigene Zweitgeräte über den Geräte-Abgleich ({@link device-sync}), fremde
 * Geräte über die empfangene Geräte-Liste ({@link device-roster-share}).
 *
 * EISERNE REGEL: Es gibt bewusst KEINEN Online-Verlauf auf dem Server. Der
 * Eintrag entsteht nur aus eigener Beobachtung, wird nie geteilt und nie
 * abgefragt. Ob jemand GERADE online ist, beantwortet weiterhin die Anwesenheit
 * (live, nichts gespeichert); dieses Merkbuch trägt nur das „sonst: zuletzt
 * gesehen vor …".
 *
 * Weil es reine Beobachtung ist, unterscheidet sich der Stand von Gerät zu
 * Gerät — das ist gewollt und keine Ungenauigkeit.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
export const STORE_KEY = localKey("aregoland_device_last_seen", {
  stays: "device",
  why: "Was DIESES Gerät selbst beobachtet hat; der Stand weicht je Gerät bewusst ab.",
});
/** Obergrenze: bei Überlauf fallen die ältesten Beobachtungen weg. */
const MAX_ENTRIES = 250;
/** Feiner als das schreibt sich nichts fort — spart Schreibzugriffe im Heiltakt. */
const WRITE_THROTTLE_MS = 60_000;

type SeenStore = Record<string, string>;

function loadStore(): SeenStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as SeenStore) : {};
  } catch {
    return {};
  }
}

function saveStore(store: SeenStore): void {
  writeLocal(STORE_KEY, JSON.stringify(store));
}

/**
 * Hält fest, dass dieses Gerät `deviceId` gerade live gesehen hat. Innerhalb
 * einer Minute wird nicht erneut geschrieben (der Selbst-Heil-Takt des
 * Geräte-Abgleichs meldet dasselbe Gerät sonst im 30-Sekunden-Rhythmus).
 */
export function markDeviceSeen(deviceId: string, at: string = new Date().toISOString()): void {
  if (!deviceId) return;
  const store = loadStore();
  const prev = store[deviceId];
  if (prev) {
    const delta = Date.parse(at) - Date.parse(prev);
    if (Number.isFinite(delta) && delta >= 0 && delta < WRITE_THROTTLE_MS) return;
    if (Number.isFinite(delta) && delta < 0) return; // nie rückwärts
  }
  store[deviceId] = at;

  const ids = Object.keys(store);
  if (ids.length > MAX_ENTRIES) {
    ids.sort((a, b) => Date.parse(store[b]) - Date.parse(store[a]));
    const trimmed: SeenStore = {};
    for (const id of ids.slice(0, MAX_ENTRIES)) trimmed[id] = store[id];
    saveStore(trimmed);
    return;
  }
  saveStore(store);
}

/** Mehrere Geräte auf einen Schlag vermerken (z.B. alle Einträge einer Liste). */
export function markDevicesSeen(deviceIds: Iterable<string>, at?: string): void {
  for (const id of deviceIds) markDeviceSeen(id, at);
}

/** Wann dieses Gerät `deviceId` zuletzt live gesehen hat (ISO) — null, wenn nie. */
export function getDeviceLastSeen(deviceId: string): string | null {
  if (!deviceId) return null;
  const at = loadStore()[deviceId];
  return typeof at === "string" && !Number.isNaN(Date.parse(at)) ? at : null;
}

/** Das ganze Merkbuch — für Listen, die viele Geräte auf einmal zeigen. */
export function getAllDeviceLastSeen(): Record<string, string> {
  return loadStore();
}

/** Merkbuch löschen — beim vollständigen Konto-Reset. */
export function deleteDeviceLastSeen(): void {
  try { localStorage.removeItem(STORE_KEY); } catch { /* egal */ }
}
