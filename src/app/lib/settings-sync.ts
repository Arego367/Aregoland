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

import { defineValuePot, registerJsonArrayPot, registerSyncedValue } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import {
  syncedLocationsValue,
  internalApplySyncableLocations,
} from "@/app/lib/weather";
import {
  CONTACT_LINK_POLICY_CHANGED_EVENT,
  CONTACT_LINK_POLICY_SYNC_AT_KEY,
  CONTACT_REQUEST_HOUSES_CHANGED_EVENT,
  CONTACT_REQUEST_HOUSES_KEY,
  CONTACT_REQUEST_POLICY_CHANGED_EVENT,
  CONTACT_REQUEST_POLICY_SYNC_AT_KEY,
  dropMirroredRequestDefaultOnce,
  internalApplyContactRequestPolicy,
  pushContactRequestPolicyToServer,
  POT_REQUEST_HOUSES,
  readContactRequestPolicySetting,
  startContactRequestPolicy,
} from "@/app/lib/contact-request-policy";
import {
  UNKNOWN_POLICY_CHANGED_EVENT,
  UNKNOWN_POLICY_SYNC_AT_KEY,
  UNKNOWN_CALL_POLICY_SYNC_AT_KEY,
  internalApplyUnknownPolicy,
  internalApplyUnknownCallPolicy,
  readUnknownPolicySetting,
  readUnknownCallPolicySetting,
} from "@/app/lib/menschen-unknown";
import {
  PRIVACY_VISIBILITY_CHANGED_EVENT,
  PRIVACY_VISIBILITY_SYNC_AT_KEY,
  internalApplyPrivacyVisibility,
  readPrivacyVisibilitySetting,
} from "@/app/lib/privacy-visibility";
import {
  JOIN_ALWAYS_MAIN_CHANGED_EVENT,
  JOIN_ALWAYS_MAIN_SYNC_AT_KEY,
  internalApplyJoinAlwaysMain,
  readJoinAlwaysMainSetting,
} from "@/app/lib/identities/join-main-setting";
import {
  COLOR_ROW_CHANGED_EVENT,
  COLOR_ROW_SYNC_AT_KEY,
  internalApplyColorRow,
  readColorRowSetting,
} from "@/app/lib/event-colors";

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

  // ── Die Schutz-Schalter (1685) ──────────────────────────────────────────
  //
  // Schalter, die bis dahin je GERÄT lagen, obwohl sie von „dir" sprechen (der
  // vierte, „Öffentlich auffindbar", ging mit dem öffentlichen Verzeichnis).
  // Ein Schutz, der nur auf dem Gerät gilt, auf dem man ihn umgelegt hat, ist
  // keiner: das andere Gerät bliebe auf dem offenen Zustand stehen, und stehen
  // bliebe damit der freiere statt der sichere (**P16**). Bei allen gilt beim
  // ERSTEN Abgleich eines Geräts „der schützendere Stand gewinnt" — die
  // Begründung steht jeweils an der Empfangsseite (`internalApply…`).

  // 2943bv: the old server default, mirrored here as if chosen, goes first.
  dropMirroredRequestDefaultOnce();
  registerSyncedValue({
    // „Kontakt-Anfragen aus Häusern" — durchgesetzt am Server, je Geräte-Kennung.
    pot: defineValuePot("setting_contact_request_policy"),
    atKey: CONTACT_REQUEST_POLICY_SYNC_AT_KEY,
    read: () => readContactRequestPolicySetting(),
    apply: (value) => internalApplyContactRequestPolicy(value),
    changeEvents: [CONTACT_REQUEST_POLICY_CHANGED_EVENT],
    afterApply: () => { void pushContactRequestPolicyToServer(); },
  });

  registerSyncedValue({
    // 6660w: „Kontakt-Anfragen über Empfehlung und Link" — likewise.
    pot: defineValuePot("setting_contact_link_policy"),
    atKey: CONTACT_LINK_POLICY_SYNC_AT_KEY,
    read: () => readContactRequestPolicySetting("link"),
    apply: (value) => internalApplyContactRequestPolicy(value, "link"),
    changeEvents: [CONTACT_LINK_POLICY_CHANGED_EVENT],
    afterApply: () => { void pushContactRequestPolicyToServer(); },
  });

  // 6660w: the own choice for a single house, one entry per house.
  registerJsonArrayPot({
    pot: POT_REQUEST_HOUSES,
    storageKey: CONTACT_REQUEST_HOUSES_KEY,
    changeEvents: [CONTACT_REQUEST_HOUSES_CHANGED_EVENT],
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
    // 4936o: „Anrufe von Unbekannten" — durchgesetzt im Anruf-Gate jedes Geräts.
    pot: defineValuePot("setting_unknown_call_policy"),
    atKey: UNKNOWN_CALL_POLICY_SYNC_AT_KEY,
    read: () => readUnknownCallPolicySetting(),
    apply: (value) => internalApplyUnknownCallPolicy(value),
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

  registerSyncedValue({
    // 3301 (U1): „Häusern immer mit meinem Hauptprofil beitreten".
    pot: defineValuePot("setting_join_always_main"),
    atKey: JOIN_ALWAYS_MAIN_SYNC_AT_KEY,
    read: () => readJoinAlwaysMainSetting(),
    apply: (value) => internalApplyJoinAlwaysMain(value),
    changeEvents: [JOIN_ALWAYS_MAIN_CHANGED_EVENT],
  });

  // The own colour row of the appointment form (4115, 0.1.42): the person's
  // quick choice, so it is the same on every one of their devices.
  registerSyncedValue({
    pot: defineValuePot("setting_calendar_colors"),
    atKey: COLOR_ROW_SYNC_AT_KEY,
    read: () => readColorRowSetting(),
    apply: (value) => internalApplyColorRow(value),
    changeEvents: [COLOR_ROW_CHANGED_EVENT],
  });

  // Hängt am Server-Stand dieses Geräts noch eine alte Anfragen-Wahl (ein
  // Versuch, sie zu schicken, scheiterte), jetzt noch einmal.
  void startContactRequestPolicy();
}
