/**
 * Kleine App-/Modul-Einstellungen — Registrierung am gemeinsamen Daten-Verteiler
 * (sync-engine.ts).
 *
 * Jede kleine, JSON-serialisierbare Einstellung (z.B. der Wetter-Heimstandort)
 * meldet sich hier mit EINEM `registerSyncedValue`-Eintrag an und wird
 * automatisch E2E zwischen den eigenen verknüpften Geräten gespiegelt — rein
 * P2P, keine Cloud nötig. Konfliktauflösung, Echo-Schutz und der eigene
 * Änderungs-Zeitstempel („wann geändert, nicht wann abgeglichen") liegen
 * zentral in der Engine.
 *
 * Externe LIVE-Daten (z.B. die Wetter-VORHERSAGE selbst) gehören bewusst NICHT
 * hierher — die holt jedes Gerät selbst frisch. Gespiegelt wird nur die eigene
 * Einstellung (welche Orte).
 */

import { registerSyncedValue } from "@/app/lib/sync-engine";
import {
  syncableLocations,
  internalApplySyncableLocations,
  type WeatherLocation,
} from "@/app/lib/weather";

let settingsSyncWired = false;

export function initSettingsSync(): void {
  if (settingsSyncWired) return;
  settingsSyncWired = true;

  registerSyncedValue({
    // Wetter-Heimstandort + manuell gesuchte Städte (GPS bleibt gerätegebunden,
    // siehe weather.ts). Aras' konkreter Fall: Heimstandort kam nicht aufs andere
    // Gerät, weil die Standorte nur lokal lagen (kein Sync).
    pot: "setting_weather_locations",
    // Bestehender LWW-Stempel-Schlüssel bleibt erhalten (kein Stempel-Verlust).
    atKey: "aregoland_app_setting_at_weather_locations",
    read: () => syncableLocations(),
    apply: (value) => {
      if (Array.isArray(value)) internalApplySyncableLocations(value as WeatherLocation[]);
    },
    changeEvents: ["aregoland-weather-locations-changed"],
  });
}
