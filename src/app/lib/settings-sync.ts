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
import { localKey } from "@/app/lib/local-store";
import {
  syncedLocationsValue,
  internalApplySyncableLocations,
} from "@/app/lib/weather";
import {
  DISCOVERABLE_CHANGED_EVENT,
  DISCOVERABLE_FIELDS_CHANGED_EVENT,
  DISCOVERABLE_FIELDS_SYNC_AT_KEY,
  DISCOVERABLE_SYNC_AT_KEY,
  internalApplyDiscoverable,
  internalApplyDiscoverableFields,
  loadDiscoverableFields,
  readDiscoverableSetting,
  reconcileDirectoryWithSwitch,
  republishDirectoryIfDiscoverable,
} from "@/app/lib/directory";
import {
  CONTACT_REQUEST_POLICY_CHANGED_EVENT,
  CONTACT_REQUEST_POLICY_SYNC_AT_KEY,
  internalApplyContactRequestPolicy,
  pushContactRequestPolicyToServer,
  readContactRequestPolicySetting,
  retryPendingContactRequestPolicyPush,
} from "@/app/lib/contact-request-policy";
import {
  UNKNOWN_POLICY_CHANGED_EVENT,
  UNKNOWN_POLICY_SYNC_AT_KEY,
  internalApplyUnknownPolicy,
  readUnknownPolicySetting,
} from "@/app/lib/menschen-unknown";
import {
  PRIVACY_VISIBILITY_CHANGED_EVENT,
  PRIVACY_VISIBILITY_SYNC_AT_KEY,
  internalApplyPrivacyVisibility,
  readPrivacyVisibilitySetting,
} from "@/app/lib/privacy-visibility";

const WEATHER_LOCATIONS_AT_KEY = localKey("aregoland_app_setting_at_weather_locations", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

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
    atKey: WEATHER_LOCATIONS_AT_KEY,
    // The value carries per-entry stamps and removal markers; `apply` merges
    // entry by entry (weather.ts `mergeSyncedLocations`) instead of replacing
    // the whole list, and says `false` when the result could not be stored.
    read: () => syncedLocationsValue(),
    apply: (value) => internalApplySyncableLocations(value),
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

  // ── Die Schutz-Schalter (1685) ──────────────────────────────────────────
  //
  // Vier Schalter, die bis dahin je GERÄT lagen, obwohl sie von „dir" sprechen.
  // Ein Schutz, der nur auf dem Gerät gilt, auf dem man ihn umgelegt hat, ist
  // keiner: das andere Gerät bliebe auf dem offenen Zustand stehen, und stehen
  // bliebe damit der freiere statt der sichere (**P16**). Bei allen vier gilt beim
  // ERSTEN Abgleich eines Geräts „der schützendere Stand gewinnt" — die
  // Begründung steht jeweils an der Empfangsseite (`internalApply…`).

  registerSyncedValue({
    // „Öffentlich auffindbar" — der Hauptschalter über dem Feld-Set oben.
    pot: defineValuePot("setting_discoverable"),
    atKey: DISCOVERABLE_SYNC_AT_KEY,
    read: () => readDiscoverableSetting(),
    apply: (value) => internalApplyDiscoverable(value),
    changeEvents: [DISCOVERABLE_CHANGED_EVENT],
    // Die Verzeichnis-Zeile gehört dem GERÄT: jedes gleicht seine eigene an.
    afterApply: () => { void reconcileDirectoryWithSwitch(); },
  });

  registerSyncedValue({
    // „Kontakt-Anfragen von Unbekannten" — durchgesetzt am Server, je Geräte-Kennung.
    pot: defineValuePot("setting_contact_request_policy"),
    atKey: CONTACT_REQUEST_POLICY_SYNC_AT_KEY,
    read: () => readContactRequestPolicySetting(),
    apply: (value) => internalApplyContactRequestPolicy(value),
    changeEvents: [CONTACT_REQUEST_POLICY_CHANGED_EVENT],
    afterApply: () => { void pushContactRequestPolicyToServer(); },
  });

  registerSyncedValue({
    // „Pakete von Unbekannten" — durchgesetzt im P2P-Empfang jedes Geräts.
    pot: defineValuePot("setting_unknown_policy"),
    atKey: UNKNOWN_POLICY_SYNC_AT_KEY,
    read: () => readUnknownPolicySetting(),
    apply: (value) => internalApplyUnknownPolicy(value),
    changeEvents: [UNKNOWN_POLICY_CHANGED_EVENT],
  });

  registerSyncedValue({
    // Profil-Sichtbarkeit je Datenfeld.
    pot: defineValuePot("setting_privacy_visibility"),
    atKey: PRIVACY_VISIBILITY_SYNC_AT_KEY,
    read: () => readPrivacyVisibilitySetting(),
    apply: (value) => internalApplyPrivacyVisibility(value),
    changeEvents: [PRIVACY_VISIBILITY_CHANGED_EVENT],
  });

  // Hängt am Server-Stand dieses Geräts noch eine alte Anfragen-Wahl (ein
  // Versuch, sie zu schicken, scheiterte), jetzt noch einmal.
  void retryPendingContactRequestPolicyPush();
}
