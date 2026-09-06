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

import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import {
  syncableLocations,
  internalApplySyncableLocations,
  type WeatherLocation,
} from "@/app/lib/weather";
import {
  DISCOVERABLE_FIELDS_CHANGED_EVENT,
  DISCOVERABLE_FIELDS_SYNC_AT_KEY,
  internalApplyDiscoverableFields,
  loadDiscoverableFields,
  republishDirectoryIfDiscoverable,
} from "@/app/lib/directory";

let settingsSyncWired = false;

export function initSettingsSync(): void {
  if (settingsSyncWired) return;
  settingsSyncWired = true;

  registerSyncedValue({
    // Wetter-Heimstandort + manuell gesuchte Städte (GPS bleibt gerätegebunden,
    // siehe weather.ts). Aras' konkreter Fall: Heimstandort kam nicht aufs andere
    // Gerät, weil die Standorte nur lokal lagen (kein Sync).
    pot: defineValuePot("setting_weather_locations"),
    // Bestehender LWW-Stempel-Schlüssel bleibt erhalten (kein Stempel-Verlust).
    atKey: "aregoland_app_setting_at_weather_locations",
    read: () => syncableLocations(),
    apply: (value) => {
      if (Array.isArray(value)) internalApplySyncableLocations(value as WeatherLocation[]);
    },
    changeEvents: ["aregoland-weather-locations-changed"],
  });

  registerSyncedValue({
    // Welche Felder im öffentlichen Verzeichnis von mir sichtbar sind (Vorname,
    // Nachname, Spitzname, kurze AL-ID). Lag bis 1253 je Gerät — der Schalter sagt
    // aber „dir", und seit die Suche je Konto nur eine Zeile ausliefert, entschied
    // sonst allein das kanonische Gerät, was sichtbar ist. Begründung und die
    // schützende Erst-Zusammenführung stehen in `directory.ts`.
    pot: defineValuePot("setting_discoverable_fields"),
    atKey: DISCOVERABLE_FIELDS_SYNC_AT_KEY,
    read: () => loadDiscoverableFields(),
    apply: (value) => internalApplyDiscoverableFields(value),
    changeEvents: [DISCOVERABLE_FIELDS_CHANGED_EVENT],
    // Der Server hält das Feld-Set je Verzeichnis-Zeile, also muss dieses Gerät
    // seine eigene Zeile neu schreiben — sonst gälte bis zum nächsten Heartbeat
    // (2 Tage) der alte Stand.
    afterApply: () => { void republishDirectoryIfDiscoverable(); },
  });
}
