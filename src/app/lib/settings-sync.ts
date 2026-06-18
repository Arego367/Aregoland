/**
 * Kleine App-/Modul-Einstellungen — Device-Sync (Aufgabe 483m).
 *
 * Synchronisiert kleine App-/Modul-Einstellungen (z.B. den Wetter-Heimstandort)
 * Ende-zu-Ende zwischen den eigenen verknüpften Geräten desselben EUDI-Hash über
 * den `device-sync.ts`-Kanal. REIN P2P — KEINE Cloud nötig: Eine Änderung wandert
 * über denselben Kanal wie Profil/Kontakte/Kalender, sobald sich zwei Geräte
 * treffen (direkt oder per Weckruf); ist gerade kein anderes Gerät online, hält
 * die persistente Outbox (device-sync.ts/483g) die Änderung, bis ein Gerät den
 * Empfang quittiert. So kommt sie an, egal ob Minuten oder Wochen später — ohne
 * dass der Nutzer je eine Cloud verbindet.
 *
 * Abgrenzung zur Cloud (486): die Cloud trägt große Dateien (Wolke), Backup und
 * den Treffpunkt-freien Abgleich; kleine App-Einstellungen gehören hierher, an
 * den laufenden P2P-Zustands-Abgleich.
 *
 * Konfliktauflösung: Last-Write-Wins über einen EIGENEN Zeitstempel pro
 * Einstellung (`aregoland_app_setting_at_<key>`) — der echte ÄNDERUNGS-Zeitpunkt
 * (wann zuletzt wirklich geändert), nie der Abgleich-/Initialisierungs-Zeitpunkt
 * (genau Aras' Punkt „wann geändert, nicht wann aktualisiert"; gleiche Lehre wie
 * own-profile-sync.ts, Ursache B). Fehlt der Stempel auf einem unveränderten
 * Bestandsgerät, gilt Epoche, damit die echte Änderung gewinnt.
 *
 * Registry-getrieben: jede synchronisierbare Einstellung beschreibt sich über
 * {@link SyncedSetting} (Lese-/Schreib-Funktion + die DOM-Events, die eine
 * Änderung anzeigen). Neue kleine Einstellungen hängen sich hier mit einem
 * Eintrag an — kein neuer Kanal nötig.
 */

import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
import {
  syncableLocations,
  internalApplySyncableLocations,
  type WeatherLocation,
} from "@/app/lib/weather";

/** Eine synchronisierbare kleine App-/Modul-Einstellung. */
interface SyncedSetting {
  /** Stabiler Sync-Schlüssel (auf der Wire + im LWW-Zeitstempel). */
  key: string;
  /** Aktueller Wert (JSON-serialisierbar) oder null, wenn nicht gesetzt. */
  read(): unknown;
  /** Wert lokal schreiben — OHNE erneut zu broadcasten (Schleifen-Schutz). */
  apply(value: unknown): void;
  /** DOM-Events, die eine lokale Änderung anzeigen → lösen einen Broadcast aus. */
  changeEvents: string[];
}

// ── Registry ─────────────────────────────────────────────────────────────────

const REGISTRY: SyncedSetting[] = [
  {
    // Wetter-Heimstandort + manuell gesuchte Städte (GPS bleibt gerätegebunden,
    // siehe weather.ts). Aras' konkreter Fall: Heimstandort kam nicht aufs andere
    // Gerät, weil die Standorte nur lokal lagen (kein Sync).
    key: "weather_locations",
    read: () => syncableLocations(),
    apply: (value) => {
      if (Array.isArray(value)) internalApplySyncableLocations(value as WeatherLocation[]);
    },
    changeEvents: ["aregoland-weather-locations-changed"],
  },
];

const AT_PREFIX = "aregoland_app_setting_at_";

function nowIso(): string {
  return new Date().toISOString();
}

function readAt(key: string): string {
  return localStorage.getItem(AT_PREFIX + key) ?? "";
}

function setAt(key: string, ts: string): void {
  localStorage.setItem(AT_PREFIX + key, ts);
}

/**
 * Letzter selbst gesendeter/angewandter Wert pro Schlüssel (serialisiert), nur im
 * Arbeitsspeicher. Verhindert, dass ein Change-Event ohne echte Wert-Änderung
 * broadcastet (z.B. der GPS-Poll, der `aregoland-weather-locations-changed`
 * feuert, obwohl die synchronisierten Standorte gleich blieben) und dass ein
 * eingehender Wert beim lokalen Anwenden gleich wieder zurück-broadcastet.
 */
const lastValue = new Map<string, string>();

function serialize(value: unknown): string {
  try { return JSON.stringify(value ?? null); } catch { return "null"; }
}

function findSetting(key: string): SyncedSetting | undefined {
  return REGISTRY.find((s) => s.key === key);
}

// ── Schreibseite ─────────────────────────────────────────────────────────────

/**
 * Broadcastet eine Einstellung, wenn ihr Wert sich seit dem letzten Senden
 * wirklich geändert hat. Hebt dabei ihren LWW-Zeitstempel auf „jetzt".
 */
function broadcastIfChanged(setting: SyncedSetting): void {
  const value = setting.read();
  const ser = serialize(value);
  if (lastValue.get(setting.key) === ser) return;
  lastValue.set(setting.key, ser);
  const updatedAt = nowIso();
  setAt(setting.key, updatedAt);
  getDeviceSync()
    .broadcast({ type: "app_setting_upsert", settingKey: setting.key, value, updatedAt, ts: updatedAt })
    .catch(() => {});
}

// ── Empfangsseite ────────────────────────────────────────────────────────────

/** Wendet einen empfangenen Einstellungs-Wert per LWW an (kein Re-Broadcast). */
function applyIncoming(settingKey: string, value: unknown, updatedAt: string): void {
  if (!updatedAt) return;
  const setting = findSetting(settingKey);
  if (!setting) return; // unbekannte Einstellung (anderer App-Stand) → ignorieren
  const cur = readAt(settingKey);
  if (cur && (Date.parse(cur) || 0) >= (Date.parse(updatedAt) || 0)) return;
  // lastValue VOR dem Anwenden setzen, damit das von apply() ausgelöste
  // Change-Event nicht sofort wieder zurück-broadcastet.
  lastValue.set(settingKey, serialize(value));
  setting.apply(value);
  setAt(settingKey, updatedAt);
}

/** Voll-Schnappschuss aller registrierten Einstellungen (Antwort auf request_snapshot). */
function buildSnapshot(): DeviceSyncEvent {
  return {
    type: "app_settings_snapshot",
    entries: REGISTRY.map((s) => ({
      settingKey: s.key,
      value: s.read(),
      updatedAt: readAt(s.key),
    })),
    ts: nowIso(),
  };
}

// ── Init: Empfangs-Listener + Change-Listener verdrahten (idempotent) ────────

let settingsSyncWired = false;

export function initSettingsSync(): void {
  if (settingsSyncWired) return;
  settingsSyncWired = true;
  const sync = getDeviceSync();

  // Aktuellen Stand als „zuletzt gesendet" merken, damit der erste, durch einen
  // unbeteiligten Vorgang ausgelöste Change-Event (gleicher Wert) nicht sendet.
  for (const s of REGISTRY) lastValue.set(s.key, serialize(s.read()));

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "app_setting_upsert": {
        applyIncoming(event.settingKey, event.value, event.updatedAt);
        break;
      }
      case "app_settings_snapshot": {
        for (const e of event.entries) applyIncoming(e.settingKey, e.value, e.updatedAt);
        break;
      }
      case "request_snapshot": {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });

  if (typeof window !== "undefined") {
    for (const s of REGISTRY) {
      for (const evname of s.changeEvents) {
        window.addEventListener(evname, () => broadcastIfChanged(s));
      }
    }
  }
}
