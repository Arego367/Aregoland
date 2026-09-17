// Wetter-Lib (Aufgabe 1306)
// ─────────────────────────────────────────────────────────────────────────────
// Direkter Client-Aufruf an Open-Meteo (api.open-meteo.com + geocoding-api).
// Kein API-Key, keine Anmeldung, EU/Schweiz-gehostet, Open Source.
//
// Privacy-Linie:
//   - Standorte leben nur in localStorage, kein Server-Sync.
//   - Wetter-Anfragen gehen direkt vom Client an Open-Meteo, NICHT über den
//     Aregoland-Server. Unsere Server-Logs sehen Standort/Anfrage nicht.
//   - Koordinaten der gespeicherten Standorte liegen lokal: in localStorage und
//     nativ in SharedPreferences (für das Homescreen-Widget). Sie verlassen das
//     Gerät nie Richtung Aregoland-Server — nur zur Wetter-Abfrage direkt an
//     Open-Meteo. Zusätzlich wird die letzte Wetter-Antwort lokal gecached
//     (für Offline-Anzeige). Server-seitige Trail-Bildung ausgeschlossen.

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const AIR_QUALITY_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';
const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const CLIMATE_URL = 'https://climate-api.open-meteo.com/v1/climate';

import { dropLocal, writeLocal, writeLocalBackground, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

export const STORAGE_LOCATIONS = localKey("aregoland_weather_locations", { travels: "pot", pot: "setting_weather_locations" });
export const STORAGE_ACTIVE = localKey("aregoland_weather_active_id", {
  stays: "device",
  why: "Welcher Standort auf diesem Gerät gerade aktiv ist; das kann der gerätegebundene GPS-Eintrag sein.",
});
const STORAGE_CACHE_PREFIX = 'aregoland_weather_cache_';
const STORAGE_AIR_CACHE_PREFIX = 'aregoland_air_cache_';
const STORAGE_MARINE_CACHE_PREFIX = 'aregoland_marine_cache_';
const STORAGE_CLIMATE_CACHE_PREFIX = 'aregoland_climate_cache_';

// Die vier Abruf-Zwischenspeicher je Standort (1685). Jedes Gerät holt die
// Vorhersage selbst frisch — gespiegelt wird nur, WELCHE Orte (Topf
// `setting_weather_locations`), nie die Daten vom Anbieter.
const weatherCacheKey = localKeyFamily(STORAGE_CACHE_PREFIX, {
  stays: "cache",
  why: "Zwischenspeicher der Wetter-Vorhersage je Standort; der nächste Abruf holt sie wieder.",
});
const airCacheKey = localKeyFamily(STORAGE_AIR_CACHE_PREFIX, {
  stays: "cache",
  why: "Zwischenspeicher der Luft-Werte je Standort; der nächste Abruf holt sie wieder.",
});
const marineCacheKey = localKeyFamily(STORAGE_MARINE_CACHE_PREFIX, {
  stays: "cache",
  why: "Zwischenspeicher der Küsten-Werte je Standort; der nächste Abruf holt sie wieder.",
});
const climateCacheKey = localKeyFamily(STORAGE_CLIMATE_CACHE_PREFIX, {
  stays: "cache",
  why: "Zwischenspeicher der Klima-Werte je Standort; der nächste Abruf holt sie wieder.",
});

// ── Native-Widget-Brücke (Aufgabe 1311; Tauri-Android-Pfad 497aq) ───────────
// Wenn die App in der nativen Hülle läuft, pflegt sie ein Homescreen-Widget.
// Das Widget hat keinen Zugriff auf localStorage — wir schicken den aktiven
// Standort als JSON an die native Brücke, dort landet er in SharedPreferences,
// und der WeatherWidgetProvider rendert von dort. Die Brücke läuft über das
// Tauri-Android-Plugin und ist im Browser/PC-Tauri ein No-Op.

import {
  nativeSetWeatherWidgetLocation,
  nativeRefreshWeatherWidget,
  nativeGetLocation,
  isMissingNativeCommand,
  isNativeShell,
} from '@/app/lib/native/bridge';
import { logDiag } from '@/app/lib/diagnostics';

function pushWidgetActiveLocation(): void {
  const loc = getActiveLocation();
  if (!loc) {
    nativeSetWeatherWidgetLocation('');
    return;
  }
  nativeSetWeatherWidgetLocation(
    JSON.stringify({
      name: loc.name,
      latitude: loc.latitude,
      longitude: loc.longitude,
      timezone: loc.timezone,
    }),
  );
}

/** Standort-Eintrag im lokalen Speicher. */
export interface WeatherLocation {
  id: string;
  /** Anzeige-Name (z.B. Stadt). Bei GPS: 'Mein Standort'. */
  name: string;
  /** Kurzer Code für die Dashboard-Mini-Anzeige (z.B. Land/Region). */
  shortLabel?: string;
  kind: 'home' | 'manual' | 'gps';
  latitude: number;
  longitude: number;
  /** Zeitzone als IANA-String (z.B. 'Europe/Berlin'). Open-Meteo liefert das mit. */
  timezone?: string;
}

export interface GeocodingHit {
  name: string;
  country?: string;
  admin1?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  postcodes?: string[];
}

export interface WeatherCurrent {
  temperature: number;
  windSpeed: number;
  weatherCode: number;
  time: string;
  isDay: boolean;
  uvIndex: number;
  /** Relative Luftfeuchtigkeit in % (0–100). */
  humidity: number;
  /** Niederschlag der letzten Stunde in mm (Regen + Schnee als Wasser-Äquivalent). */
  precipitation: number;
  /** Bewölkungsgrad in % (0–100). */
  cloudCover: number;
  /** Gefühlte Temperatur in °C (Open-Meteo apparent_temperature). */
  apparentTemperature: number;
  /** Luftdruck an der Erdoberfläche in hPa. */
  surfacePressure: number;
  /** Horizontale Sichtweite in Metern (Open-Meteo liefert m). */
  visibility: number;
  /** Windrichtung in Grad (0=N, 90=O, 180=S, 270=W) — Wind kommt aus dieser Richtung. */
  windDirection: number;
  /** Windböen in km/h. */
  windGusts: number;
  /** Taupunkt in °C. */
  dewPoint: number;
  /** Bewölkung niedrige Schicht (< 3 km) in %. */
  cloudCoverLow: number;
  /** Bewölkung mittlere Schicht (3–8 km) in %. */
  cloudCoverMid: number;
  /** Bewölkung hohe Schicht (> 8 km) in %. */
  cloudCoverHigh: number;
}

export interface WeatherHourly {
  time: string[];
  temperature: number[];
  weatherCode: number[];
  precipitationProbability: number[];
  /** Niederschlagsmenge pro Stunde in mm. */
  precipitation: number[];
  /** Relative Luftfeuchtigkeit pro Stunde in %. */
  humidity: number[];
  /** Schneefall pro Stunde in cm. */
  snowfall: number[];
}

export interface WeatherDaily {
  time: string[];
  weatherCode: number[];
  temperatureMax: number[];
  temperatureMin: number[];
  precipitationProbabilityMax: number[];
  uvIndexMax: number[];
  sunrise: string[];
  sunset: string[];
  /** Tages-Niederschlagssumme in mm. */
  precipitationSum: number[];
  /** Tages-Schneefallsumme in cm. */
  snowfallSum: number[];
  /** Sonnenscheindauer in Sekunden pro Tag (Open-Meteo: Sekunden mit direkter Sonneneinstrahlung > 120 W/m²). */
  sunshineDuration: number[];
}

export interface WeatherSnapshot {
  fetchedAt: number;
  current: WeatherCurrent;
  hourly: WeatherHourly;
  daily: WeatherDaily;
  timezone: string;
  /**
   * UTC-Offset des Standorts in Sekunden (aus `utc_offset_seconds` der API).
   * Nötig, weil timezone=auto die Stunden-Zeitstempel als Orts-Lokalzeit OHNE
   * Offset-Suffix liefert — siehe upcomingHours.
   */
  utcOffsetSeconds: number;
}

// ── Air-Quality + Pollen (Aufgabe 1314) ────────────────────────────────────
// Zweiter Open-Meteo-Endpoint (air-quality-api.open-meteo.com). Eigener Cache,
// eigener Snapshot, gleicher Polling-Tick — wird parallel zum Wetter geholt.

export type PollenKind =
  | 'alder'
  | 'birch'
  | 'grass'
  | 'mugwort'
  | 'olive'
  | 'ragweed';

export interface AirQualityCurrent {
  europeanAqi: number;
  pm2_5: number;
  pm10: number;
  nitrogenDioxide: number;
  ozone: number;
  time: string;
}

/** Pollen-Wert pro Sorte: aktueller Stunden-Wert (grains/m³) und Tages-Maximum. */
export type PollenCurrent = Record<PollenKind, { current: number; dayMax: number }>;

export interface AirQualitySnapshot {
  fetchedAt: number;
  current: AirQualityCurrent;
  pollen: PollenCurrent;
}

// ── Marine (Aufgabe 1316) ──────────────────────────────────────────────────
// Dritter Open-Meteo-Endpoint (marine-api.open-meteo.com). Liefert Wellengang,
// Wassertemperatur (sea_surface_temperature) und stündliche Meeresspiegel-Höhe
// (sea_level_height_msl), aus der wir lokale Hoch- und Niedrigwasser-Zeiten
// herauslesen. Open-Meteo bietet keinen direkten Tide-High/Low-Endpoint —
// die Extremstellen-Erkennung läuft im Client.
//
// Für Binnenland-Koordinaten liefert die API null/leere Werte. Das UI rendert
// dann gar nichts — Auto-Detect Küstennähe ohne separaten Lookup.

export interface MarineCurrent {
  /** Signifikante Wellenhöhe (m). null wenn kein Meer in der Nähe. */
  waveHeight: number | null;
  /** Wellen-Anlauf-Richtung in Grad (0=N, 90=O). null wenn kein Meer. */
  waveDirection: number | null;
  /** Wellen-Periode (s). */
  wavePeriod: number | null;
  /** Wind-Wellen-Höhe (m) — vom lokalen Wind erzeugter Wellenanteil. */
  windWaveHeight: number | null;
  windWaveDirection: number | null;
  windWavePeriod: number | null;
  /** Schwell-Wellen-Höhe (m) — Dünung aus entfernten Wind-Feldern. */
  swellWaveHeight: number | null;
  swellWaveDirection: number | null;
  swellWavePeriod: number | null;
  /** Wassertemperatur (°C) an der Oberfläche. null abseits der Küste. */
  seaSurfaceTemperature: number | null;
  /** Zeitstempel der gemessenen Werte (ISO). */
  time: string;
}

export interface TideEvent {
  /** ISO-Zeitstempel des Extremums. */
  time: string;
  /** Meeresspiegel-Höhe gegen MSL (m). */
  height: number;
  /** Hoch- oder Niedrigwasser. */
  kind: 'high' | 'low';
}

export interface MarineSnapshot {
  fetchedAt: number;
  current: MarineCurrent;
  /** Bevorstehende Hoch-/Niedrigwasser, chronologisch sortiert. Leer wenn keine Daten. */
  tides: TideEvent[];
}

// ── Klima-Trends (Aufgabe 1317) ────────────────────────────────────────────
// Vierter Open-Meteo-Endpoint (climate-api.open-meteo.com). Liefert auf 10 km
// downscaled CMIP6-HighResMIP-Projektionen — historische Läufe (1950–2014) und
// Zukunftsläufe unter SSP5-8.5 (2015–2050). Open-Meteo's freier Klima-Endpunkt
// bietet nur das SSP5-8.5-Szenario; die Bandbreite „optimistisch / mittel /
// pessimistisch" entsteht über drei Modelle unterschiedlicher Klimasensitivität
// (MPI_ESM1_2_XR low, EC_Earth3P_HR medium, MRI_AGCM3_2_S high).
//
// Datenmenge: ~100 Jahre × Tag × 3 Modelle × 2 Variablen → wir aggregieren
// clientseitig zu Jahresmitteln (Temperatur) und Jahressummen (Niederschlag)
// und cachen nur diese kompakte Form (≈ 5 KB pro Standort). TTL: 30 Tage.

/** Klima-Szenario — Mapping auf Modell-Sensitivität, da Open-Meteo nur SSP5-8.5 bietet. */
export type ClimateScenario = 'optimistic' | 'medium' | 'pessimistic';

/** Modelle nach Klimasensitivität geordnet. Quelle: CMIP6-HighResMIP-Doku. */
export const CLIMATE_MODELS: Record<ClimateScenario, string> = {
  optimistic: 'MPI_ESM1_2_XR',
  medium: 'EC_Earth3P_HR',
  pessimistic: 'MRI_AGCM3_2_S',
};

/**
 * Festes Basis-Szenario für die Vergangenheit. Der historische Verlauf (bis 2020)
 * ist ein fester Ortswert und darf nicht vom Szenario-Picker abhängen — sonst
 * verschiebt das Umschalten der Zukunfts-Szenarien auch den Vergangenheits-Vergleich.
 * Das mittlere Modell dient als neutraler Anker für den historischen Verlauf.
 */
export const CLIMATE_PAST_BASELINE: ClimateScenario = 'medium';

/** Jahresaggregat pro Szenario: Durchschnittstemperatur und Niederschlagssumme. */
export interface ClimateYearPoint {
  year: number;
  /** °C, Jahresmittel aus daily.temperature_2m_mean. NaN wenn keine Tage abgedeckt. */
  temperatureMean: number;
  /** mm, Jahressumme aus daily.precipitation_sum. */
  precipitationSum: number;
}

export interface ClimateSnapshot {
  fetchedAt: number;
  /** Pro Szenario sortierte Jahreszeitreihe (1950–2050). */
  series: Record<ClimateScenario, ClimateYearPoint[]>;
}

// ── View-Konfiguration (Aufgabe 1321) ──────────────────────────────────────
// Welche Wetter-Werte der Nutzer im Wetter-Screen sehen will und in welcher
// Reihenfolge. Pro Aregoland-Identität in localStorage, kein Server-Sync.

/** Ein konfigurierbarer Wetter-Wert (Karte/Sektion im Wetter-Screen). */
export type WeatherValueId =
  | 'current'
  | 'uv'
  | 'sun'
  | 'moon'
  | 'cloud_cover'
  | 'apparent_temperature'
  | 'pressure'
  | 'visibility'
  | 'wind_direction'
  | 'wind_gusts'
  | 'dew_point'
  | 'sunshine_duration'
  | 'cloud_layers'
  | 'air_quality'
  | 'pollen'
  | 'marine'
  | 'hourly'
  | 'weekly'
  | 'climate';

export interface WeatherViewItem {
  id: WeatherValueId;
  visible: boolean;
}

/**
 * Default-Reihenfolge im Wetter-Screen: nach der aktuellen Stadt-Karte zuerst
 * Stunden-Verlauf, dann Wochenvorschau, danach alle weiteren Werte (Aufgabe 411).
 */
export const WEATHER_VALUE_DEFAULTS: WeatherValueId[] = [
  'current',
  'hourly',
  'weekly',
  'uv',
  'sun',
  'moon',
  'cloud_cover',
  'apparent_temperature',
  'pressure',
  'visibility',
  'wind_direction',
  'wind_gusts',
  'dew_point',
  'sunshine_duration',
  'cloud_layers',
  'air_quality',
  'pollen',
  'marine',
  'climate',
];

export const STORAGE_VIEW_PREFIX = 'aregoland.weather.view.v1.';

const weatherViewKey = localKeyFamily(STORAGE_VIEW_PREFIX, {
  stays: "device",
  why: "Die Wetter-Ansicht ist bewusst je Gerät.",
});

function weatherViewStorageKey(deviceId: string | null | undefined): LocalKey {
  return weatherViewKey(deviceId && deviceId.length > 0 ? deviceId : 'default');
}

/**
 * Wetter-View-Konfiguration laden. Neue Werte (die nach dem letzten Speichern
 * dazugekommen sind) hängen wir hinten an mit `visible: true`, damit Nutzer
 * sie nicht „verlieren" wenn die App neue Datenfelder bekommt.
 */
export function loadWeatherView(deviceId: string | null | undefined): WeatherViewItem[] {
  let stored: WeatherViewItem[] = [];
  try {
    const raw = localStorage.getItem(weatherViewStorageKey(deviceId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        stored = parsed.filter(
          (x): x is WeatherViewItem =>
            x && typeof x.id === 'string' && typeof x.visible === 'boolean',
        );
      }
    }
  } catch {
    /* ignore */
  }
  const known = new Set<WeatherValueId>(WEATHER_VALUE_DEFAULTS);
  const result: WeatherViewItem[] = [];
  const seen = new Set<WeatherValueId>();
  for (const item of stored) {
    const id = item.id as WeatherValueId;
    if (known.has(id) && !seen.has(id)) {
      result.push({ id, visible: item.visible });
      seen.add(id);
    }
  }
  for (const id of WEATHER_VALUE_DEFAULTS) {
    if (!seen.has(id)) result.push({ id, visible: true });
  }
  return result;
}

export function saveWeatherView(
  deviceId: string | null | undefined,
  items: WeatherViewItem[],
): boolean {
  const ok = writeLocal(weatherViewStorageKey(deviceId), JSON.stringify(items));
  window.dispatchEvent(new CustomEvent('aregoland-weather-view-changed'));
  return ok;
}

export function resetWeatherView(deviceId: string | null | undefined): WeatherViewItem[] {
  localStorage.removeItem(weatherViewStorageKey(deviceId));
  window.dispatchEvent(new CustomEvent('aregoland-weather-view-changed'));
  return loadWeatherView(deviceId);
}

// ── Stunden-Vorschau im Dashboard-Kopf (Aufgabe 438) ───────────────────────
// Im Dashboard-Header ist neben der Wetter-Mini-Anzeige Platz für eine kleine
// Vorschau der nächsten Stunden. Wie viele Stunden gezeigt werden (0 = aus),
// pflegt der Nutzer in „Startseite → Wetter-Anzeige". Persistenz wie die
// View-Konfiguration pro Gerät in localStorage.

/** Standard-Anzahl der Vorschau-Stunden im Dashboard-Kopf. */
export const WEATHER_HEADER_HOURS_DEFAULT = 3;
/** Maximale Anzahl der Vorschau-Stunden im Dashboard-Kopf. */
export const WEATHER_HEADER_HOURS_MAX = 6;

export const STORAGE_HEADER_HOURS_PREFIX = 'aregoland.weather.headerHours.v1.';

const weatherHeaderHoursKey = localKeyFamily(STORAGE_HEADER_HOURS_PREFIX, {
  stays: "device",
  why: "Anzahl der Vorschau-Stunden im Kopf der Startseite, je Gerät.",
});

function weatherHeaderHoursStorageKey(deviceId: string | null | undefined): LocalKey {
  return weatherHeaderHoursKey(deviceId && deviceId.length > 0 ? deviceId : 'default');
}

/** Anzahl der Vorschau-Stunden laden (auf 0…MAX begrenzt, Default bei ungültig). */
export function loadWeatherHeaderHours(deviceId: string | null | undefined): number {
  try {
    const raw = localStorage.getItem(weatherHeaderHoursStorageKey(deviceId));
    if (raw === null) return WEATHER_HEADER_HOURS_DEFAULT;
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n)) return WEATHER_HEADER_HOURS_DEFAULT;
    return Math.max(0, Math.min(WEATHER_HEADER_HOURS_MAX, n));
  } catch {
    return WEATHER_HEADER_HOURS_DEFAULT;
  }
}

export function saveWeatherHeaderHours(deviceId: string | null | undefined, hours: number): boolean {
  const clamped = Math.max(0, Math.min(WEATHER_HEADER_HOURS_MAX, Math.round(hours)));
  const ok = writeLocal(weatherHeaderHoursStorageKey(deviceId), String(clamped));
  window.dispatchEvent(new CustomEvent('aregoland-weather-header-hours-changed'));
  return ok;
}

/** Eine kommende Stunde für die Kopf-Vorschau. */
export interface UpcomingHour {
  iso: string;
  weatherCode: number;
  temperature: number;
  precipitationProbability: number;
}

/**
 * Die nächsten `count` vollen Stunden aus dem Snapshot (ab der kommenden Stunde,
 * vergangene werden übersprungen). Leeres Array bei count ≤ 0 oder ohne Daten.
 */
export function upcomingHours(snap: WeatherSnapshot, count: number): UpcomingHour[] {
  if (count <= 0) return [];
  const now = Date.now();
  // timezone=auto liefert die Stunden-Zeitstempel als Orts-Lokalzeit OHNE
  // Offset-Suffix. `new Date(iso)` würde sie als Browser-Lokalzeit lesen — der
  // Vergleich gegen Date.now() (UTC) verschöbe den Filter um die Zeitzonen-
  // Differenz und übersprünge die falschen Stunden (gleicher Fix wie bei
  // Air-Quality/Marine, Audit 586s). Den API-Offset abziehen ergibt den echten
  // UTC-Zeitpunkt. Alt-Cache ohne Feld → Offset 0 (selbstkorrigierend beim
  // nächsten Forecast).
  const utcOffsetSeconds =
    typeof snap.utcOffsetSeconds === 'number' ? snap.utcOffsetSeconds : 0;
  const out: UpcomingHour[] = [];
  for (let i = 0; i < snap.hourly.time.length && out.length < count; i++) {
    const iso = snap.hourly.time[i];
    const tMs = Date.parse(iso + 'Z') - utcOffsetSeconds * 1000;
    if (Number.isNaN(tMs) || tMs <= now) continue;
    out.push({
      iso,
      weatherCode: snap.hourly.weatherCode[i] ?? 0,
      temperature: snap.hourly.temperature[i] ?? 0,
      precipitationProbability: snap.hourly.precipitationProbability[i] ?? 0,
    });
  }
  return out;
}

// ── Storage ────────────────────────────────────────────────────────────────

/**
 * Einen Wetter-Zwischenspeicher ablegen — still, aber GEFANGEN (1445s).
 *
 * Diese vier Töpfe (Vorhersage, Luft, Küste, Klima) sind Abrufe, die sich von
 * selbst erneuern: geht einer verloren, holt ihn der nächste Abruf wieder. Ein
 * verlorener Schreibvorgang ist hier also wirklich egal — WERFEN ist es nicht,
 * denn er fliegt sonst mitten aus einem Hintergrund-Abruf heraus.
 *
 * **Bewusst NICHT über `writeLocal`, sondern `writeLocalBackground`.** Der ehrliche Weg zählt jede Ablehnung
 * mit, und an diesem Zähler hängt der Riegel des Daten-Verteilers („ist bei
 * DIESEM Vorgang etwas nicht in den Speicher gekommen?", `0 App Module.md`
 * 0.48). Ein Wetter-Abruf, der nebenher hereinkommt, würde einen gerade
 * laufenden Abgleich verfälschen — dieselbe Begründung wie bei den Aufräum-
 * Markern in `chat-media.ts`. Ein Zwischenspeicher, den niemand vermisst,
 * darf keinen fremden Vorgang umstoßen.
 */
function cacheWrite(key: LocalKey, snap: unknown): void {
  // Still über den Hintergrund-Weg der Speicher-Tür: kein Merker, kein Zähler
  // (siehe oben), und ein verlorener Schreibvorgang wirft nicht.
  writeLocalBackground(key, JSON.stringify(snap));
}


export function loadLocations(): WeatherLocation[] {
  try {
    const raw = localStorage.getItem(STORAGE_LOCATIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocations(list: WeatherLocation[]): boolean {
  const ok = writeLocal(STORAGE_LOCATIONS, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent('aregoland-weather-locations-changed'));
  pushWidgetActiveLocation();
  return ok;
}

export function getActiveLocationId(): string | null {
  return localStorage.getItem(STORAGE_ACTIVE);
}

export function setActiveLocationId(id: string | null): boolean {
  // Wegnehmen macht Platz statt ihn zu verbrauchen und geht darum immer.
  let ok = true;
  if (id) ok = writeLocal(STORAGE_ACTIVE, id);
  else dropLocal(STORAGE_ACTIVE);
  window.dispatchEvent(new CustomEvent('aregoland-weather-active-changed'));
  pushWidgetActiveLocation();
  return ok;
}

export function getActiveLocation(): WeatherLocation | null {
  const id = getActiveLocationId();
  const list = loadLocations();
  if (id) {
    const hit = list.find((l) => l.id === id);
    if (hit) return hit;
  }
  return list[0] ?? null;
}

export function addLocation(loc: Omit<WeatherLocation, 'id'>): WeatherLocation {
  const list = loadLocations();
  // GPS-Eintrag immer nur einmal — neue Position überschreibt vorhandene.
  if (loc.kind === 'gps') {
    const filtered = list.filter((l) => l.kind !== 'gps');
    const entry: WeatherLocation = { id: `gps`, ...loc };
    // Feste id `gps` wird wiederverwendet: den Cache der alten Position leeren,
    // sonst zeigt die Anzeige kurz das Wetter des alten Orts unter dem neuen
    // Namen, bis der erste Forecast durchläuft (Audit 103/3.6).
    clearLocationCaches(entry.id);
    filtered.unshift(entry);
    saveLocations(filtered);
    return entry;
  }
  // Home-Eintrag ebenfalls nur einmal.
  if (loc.kind === 'home') {
    const filtered = list.filter((l) => l.kind !== 'home');
    const entry: WeatherLocation = { id: `home`, ...loc };
    // Feste id `home` wird wiederverwendet — Cache der alten Heimat leeren
    // (gleiches Stale-Cache-Problem wie beim GPS-Zweig, Audit 103/3.6).
    clearLocationCaches(entry.id);
    filtered.unshift(entry);
    saveLocations(filtered);
    return entry;
  }
  const entry: WeatherLocation = {
    id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...loc,
  };
  list.push(entry);
  saveLocations(list);
  return entry;
}

/** Wetter-/Luft-/Marine-/Klima-Cache eines Standorts (per id) leeren. */
function clearLocationCaches(id: string): void {
  localStorage.removeItem(STORAGE_CACHE_PREFIX + id);
  localStorage.removeItem(STORAGE_AIR_CACHE_PREFIX + id);
  localStorage.removeItem(STORAGE_MARINE_CACHE_PREFIX + id);
  localStorage.removeItem(STORAGE_CLIMATE_CACHE_PREFIX + id);
}

export function removeLocation(id: string): void {
  const list = loadLocations().filter((l) => l.id !== id);
  saveLocations(list);
  clearLocationCaches(id);
  if (getActiveLocationId() === id) setActiveLocationId(list[0]?.id ?? null);
}

// ── P2P-Geräte-Abgleich der Standorte (Aufgabe 483m) ─────────────────────────
// Heimstandort + manuell gesuchte Städte folgen dem Nutzer über seine Geräte —
// rein P2P über den device-sync-Kanal, OHNE Cloud-Pflicht (siehe settings-sync.ts).
// Der GPS-Eintrag (`kind: 'gps'`) ist gerätegebunden und wird bewusst NICHT
// synchronisiert (jedes Gerät hat seine eigene Position).

/** Synchronisierbare Standorte: alles außer dem gerätegebundenen GPS-Eintrag. */
export function syncableLocations(): WeatherLocation[] {
  return loadLocations().filter((l) => l.kind !== 'gps');
}

/**
 * Vom Geräte-Abgleich empfangene Standorte anwenden, OHNE erneut zu broadcasten.
 * Ersetzt die lokalen Nicht-GPS-Einträge durch die eingehenden; der lokale
 * GPS-Eintrag bleibt erhalten (gerätegebunden). Heim-/Manuell-Einträge zuerst,
 * damit `getActiveLocation` (Fallback `list[0]`) sinnvoll greift.
 */
export function internalApplySyncableLocations(incoming: WeatherLocation[]): void {
  const gps = loadLocations().filter((l) => l.kind === 'gps');
  const clean = incoming.filter((l) => l && typeof l.id === 'string' && l.kind !== 'gps');
  saveLocations([...clean, ...gps]);
}

// ── Cache ──────────────────────────────────────────────────────────────────

export function loadCachedSnapshot(locationId: string): WeatherSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_CACHE_PREFIX + locationId);
    if (!raw) return null;
    return JSON.parse(raw) as WeatherSnapshot;
  } catch {
    return null;
  }
}

function saveCachedSnapshot(locationId: string, snap: WeatherSnapshot): void {
  cacheWrite(weatherCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-weather-snapshot-changed', { detail: { locationId } }),
  );
  // Wenn das gerade aktualisierte Standort der aktive ist, das native Widget
  // ebenfalls refreshen — es macht seinen eigenen Open-Meteo-Aufruf, wir
  // teilen ihm nur „neuer Datenstand verfuegbar" mit.
  if (locationId === getActiveLocationId()) {
    nativeRefreshWeatherWidget();
  }
}

// ── Open-Meteo API ─────────────────────────────────────────────────────────

/** PLZ oder Stadt suchen. Liefert bis zu 10 Treffer. */
export async function geocode(query: string, signal?: AbortSignal): Promise<GeocodingHit[]> {
  const url = new URL(GEOCODING_URL);
  url.searchParams.set('name', query);
  url.searchParams.set('count', '10');
  url.searchParams.set('language', 'de');
  url.searchParams.set('format', 'json');
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data.results)) return [];
  return data.results.map((r: any) => ({
    name: r.name,
    country: r.country,
    admin1: r.admin1,
    latitude: r.latitude,
    longitude: r.longitude,
    timezone: r.timezone,
    postcodes: r.postcodes,
  }));
}

/** Aktuelles Wetter + Stunden- und Tages-Vorschau für einen Standort holen. */
export async function fetchForecast(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<WeatherSnapshot> {
  const url = new URL(FORECAST_URL);
  url.searchParams.set('latitude', latitude.toString());
  url.searchParams.set('longitude', longitude.toString());
  url.searchParams.set(
    'current',
    [
      'temperature_2m',
      'weather_code',
      'wind_speed_10m',
      'is_day',
      'uv_index',
      'relative_humidity_2m',
      'precipitation',
      'cloud_cover',
      'apparent_temperature',
      'surface_pressure',
      'visibility',
      'wind_direction_10m',
      'wind_gusts_10m',
      'dew_point_2m',
      'cloud_cover_low',
      'cloud_cover_mid',
      'cloud_cover_high',
    ].join(','),
  );
  url.searchParams.set(
    'hourly',
    'temperature_2m,weather_code,precipitation_probability,precipitation,relative_humidity_2m,snowfall',
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset,precipitation_sum,snowfall_sum,sunshine_duration',
  );
  url.searchParams.set('forecast_days', '7');
  url.searchParams.set('timezone', 'auto');
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Forecast HTTP ${res.status}`);
  const data = await res.json();
  return {
    fetchedAt: Date.now(),
    timezone: data.timezone ?? 'UTC',
    utcOffsetSeconds:
      typeof data.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0,
    current: {
      temperature: data.current?.temperature_2m ?? 0,
      windSpeed: data.current?.wind_speed_10m ?? 0,
      weatherCode: data.current?.weather_code ?? 0,
      time: data.current?.time ?? '',
      isDay: data.current?.is_day === 1,
      uvIndex: data.current?.uv_index ?? 0,
      humidity: data.current?.relative_humidity_2m ?? 0,
      precipitation: data.current?.precipitation ?? 0,
      cloudCover: data.current?.cloud_cover ?? 0,
      apparentTemperature: data.current?.apparent_temperature ?? 0,
      surfacePressure: data.current?.surface_pressure ?? 0,
      visibility: data.current?.visibility ?? 0,
      windDirection: data.current?.wind_direction_10m ?? 0,
      windGusts: data.current?.wind_gusts_10m ?? 0,
      dewPoint: data.current?.dew_point_2m ?? 0,
      cloudCoverLow: data.current?.cloud_cover_low ?? 0,
      cloudCoverMid: data.current?.cloud_cover_mid ?? 0,
      cloudCoverHigh: data.current?.cloud_cover_high ?? 0,
    },
    hourly: {
      time: data.hourly?.time ?? [],
      temperature: data.hourly?.temperature_2m ?? [],
      weatherCode: data.hourly?.weather_code ?? [],
      precipitationProbability: data.hourly?.precipitation_probability ?? [],
      precipitation: data.hourly?.precipitation ?? [],
      humidity: data.hourly?.relative_humidity_2m ?? [],
      snowfall: data.hourly?.snowfall ?? [],
    },
    daily: {
      time: data.daily?.time ?? [],
      weatherCode: data.daily?.weather_code ?? [],
      temperatureMax: data.daily?.temperature_2m_max ?? [],
      temperatureMin: data.daily?.temperature_2m_min ?? [],
      precipitationProbabilityMax: data.daily?.precipitation_probability_max ?? [],
      uvIndexMax: data.daily?.uv_index_max ?? [],
      sunrise: data.daily?.sunrise ?? [],
      sunset: data.daily?.sunset ?? [],
      precipitationSum: data.daily?.precipitation_sum ?? [],
      snowfallSum: data.daily?.snowfall_sum ?? [],
      sunshineDuration: data.daily?.sunshine_duration ?? [],
    },
  };
}

/** Standort aktualisieren — Forecast holen und cachen. */
export async function refreshLocation(loc: WeatherLocation): Promise<WeatherSnapshot> {
  const snap = await fetchForecast(loc.latitude, loc.longitude);
  saveCachedSnapshot(loc.id, snap);
  return snap;
}

// ── Air-Quality-Cache ──────────────────────────────────────────────────────

export function loadCachedAirQuality(locationId: string): AirQualitySnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_AIR_CACHE_PREFIX + locationId);
    if (!raw) return null;
    return JSON.parse(raw) as AirQualitySnapshot;
  } catch {
    return null;
  }
}

function saveCachedAirQuality(locationId: string, snap: AirQualitySnapshot): void {
  cacheWrite(airCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-air-snapshot-changed', { detail: { locationId } }),
  );
}

const POLLEN_KINDS: PollenKind[] = ['alder', 'birch', 'grass', 'mugwort', 'olive', 'ragweed'];

function pollenFieldName(kind: PollenKind): string {
  // Open-Meteo nutzt das Schema "<sort>_pollen", lowercase.
  return `${kind}_pollen`;
}

/**
 * Aktuelle Luftqualität + Pollen für einen Standort holen.
 * Endpoint: air-quality-api.open-meteo.com — gleicher Anbieter, gleiche
 * Privacy-Linie wie der Forecast-Aufruf (direkt vom Client, kein Proxy).
 */
export async function fetchAirQuality(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<AirQualitySnapshot> {
  const url = new URL(AIR_QUALITY_URL);
  url.searchParams.set('latitude', latitude.toString());
  url.searchParams.set('longitude', longitude.toString());
  url.searchParams.set('current', 'european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone');
  url.searchParams.set(
    'hourly',
    POLLEN_KINDS.map(pollenFieldName).join(','),
  );
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '1');
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Air-Quality HTTP ${res.status}`);
  const data = await res.json();

  // Aus der Stunden-Reihe den aktuellen Wert (nächste Stunde ≤ now) und das
  // Tages-Maximum ableiten — die Saison-Logik unten wertet das Tages-Maximum aus.
  const hourly = data.hourly ?? {};
  const times: string[] = hourly.time ?? [];
  // timezone=auto liefert die Stunden-Zeitstempel als Orts-Lokalzeit OHNE
  // Offset-Suffix. `new Date(t)` würde sie als Browser-Lokalzeit lesen — der
  // Vergleich gegen Date.now() (UTC) verschöbe currentIdx dann um die
  // Zeitzonen-Differenz und träfe die falsche Stunde (gleicher Latenzfehler wie
  // im Gezeiten-Filter, siehe extractTideEvents). Den API-Offset abziehen, um
  // den echten UTC-Zeitpunkt zu bekommen.
  const utcOffsetSeconds: number =
    typeof data.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;
  const now = Date.now();
  let currentIdx = 0;
  for (let i = 0; i < times.length; i++) {
    const t = Date.parse(times[i] + 'Z') - utcOffsetSeconds * 1000;
    if (Number.isFinite(t) && t <= now) currentIdx = i;
    else if (Number.isFinite(t)) break;
  }
  const pollen = {} as PollenCurrent;
  for (const kind of POLLEN_KINDS) {
    const series: (number | null)[] = hourly[pollenFieldName(kind)] ?? [];
    const current = typeof series[currentIdx] === 'number' ? (series[currentIdx] as number) : 0;
    let dayMax = 0;
    for (const v of series) {
      if (typeof v === 'number' && v > dayMax) dayMax = v;
    }
    pollen[kind] = { current, dayMax };
  }

  return {
    fetchedAt: Date.now(),
    current: {
      europeanAqi: data.current?.european_aqi ?? 0,
      pm2_5: data.current?.pm2_5 ?? 0,
      pm10: data.current?.pm10 ?? 0,
      nitrogenDioxide: data.current?.nitrogen_dioxide ?? 0,
      ozone: data.current?.ozone ?? 0,
      time: data.current?.time ?? '',
    },
    pollen,
  };
}

/** Air-Quality für einen Standort holen + cachen. */
export async function refreshAirQuality(loc: WeatherLocation): Promise<AirQualitySnapshot> {
  const snap = await fetchAirQuality(loc.latitude, loc.longitude);
  saveCachedAirQuality(loc.id, snap);
  return snap;
}

// ── Marine-Cache ───────────────────────────────────────────────────────────

export function loadCachedMarine(locationId: string): MarineSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_MARINE_CACHE_PREFIX + locationId);
    if (!raw) return null;
    return JSON.parse(raw) as MarineSnapshot;
  } catch {
    return null;
  }
}

function saveCachedMarine(locationId: string, snap: MarineSnapshot): void {
  cacheWrite(marineCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-marine-snapshot-changed', { detail: { locationId } }),
  );
}

/**
 * Aktuellen Wellengang, Wassertemperatur und die nächsten Hoch-/Niedrigwasser
 * für einen Standort holen. Endpoint: marine-api.open-meteo.com.
 * Für Binnenland-Koordinaten liefert die API null-Werte — der Aufrufer kann
 * anhand von waveHeight === null && seaSurfaceTemperature === null entscheiden,
 * die Sektion auszublenden.
 */
export async function fetchMarine(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<MarineSnapshot> {
  const url = new URL(MARINE_URL);
  url.searchParams.set('latitude', latitude.toString());
  url.searchParams.set('longitude', longitude.toString());
  url.searchParams.set(
    'current',
    [
      'wave_height',
      'wave_direction',
      'wave_period',
      'wind_wave_height',
      'wind_wave_direction',
      'wind_wave_period',
      'swell_wave_height',
      'swell_wave_direction',
      'swell_wave_period',
      'sea_surface_temperature',
    ].join(','),
  );
  url.searchParams.set('hourly', 'sea_level_height_msl');
  url.searchParams.set('forecast_days', '2');
  url.searchParams.set('timezone', 'auto');
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error("Marine HTTP " + res.status);
  const data = await res.json();
  // timezone=auto liefert die Stunden-Zeitstempel als Orts-Lokalzeit OHNE
  // Offset-Suffix. Den Offset der API mitnehmen, damit extractTideEvents die
  // Strings nicht fälschlich als Browser-Lokalzeit liest (siehe dort).
  const utcOffsetSeconds: number =
    typeof data.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;

  const cur = data.current ?? {};
  const current: MarineCurrent = {
    waveHeight: cur.wave_height ?? null,
    waveDirection: cur.wave_direction ?? null,
    wavePeriod: cur.wave_period ?? null,
    windWaveHeight: cur.wind_wave_height ?? null,
    windWaveDirection: cur.wind_wave_direction ?? null,
    windWavePeriod: cur.wind_wave_period ?? null,
    swellWaveHeight: cur.swell_wave_height ?? null,
    swellWaveDirection: cur.swell_wave_direction ?? null,
    swellWavePeriod: cur.swell_wave_period ?? null,
    seaSurfaceTemperature: cur.sea_surface_temperature ?? null,
    time: cur.time ?? '',
  };

  const tides = extractTideEvents(
    data.hourly?.time ?? [],
    data.hourly?.sea_level_height_msl ?? [],
    utcOffsetSeconds,
  );

  return { fetchedAt: Date.now(), current, tides };
}

/** Marine-Daten holen + cachen. */
export async function refreshMarine(loc: WeatherLocation): Promise<MarineSnapshot> {
  const snap = await fetchMarine(loc.latitude, loc.longitude);
  saveCachedMarine(loc.id, snap);
  return snap;
}

// ── Gezeiten-Erkennung ─────────────────────────────────────────────────────
// Open-Meteo liefert keinen direkten Hoch-/Niedrigwasser-Endpoint. Wir scannen
// die stündliche sea_level_height_msl-Reihe nach lokalen Extremstellen:
// h[i] > h[i-1] und h[i] > h[i+1] → Hochwasser; umgekehrt → Niedrigwasser.
// Auflösung ist stündlich (genau genug für Anzeige im Wetter-Screen).

function extractTideEvents(
  times: string[],
  heights: (number | null)[],
  utcOffsetSeconds: number,
): TideEvent[] {
  const events: TideEvent[] = [];
  const nowMs = Date.now();
  for (let i = 1; i < heights.length - 1; i++) {
    const prev = heights[i - 1];
    const cur = heights[i];
    const next = heights[i + 1];
    if (typeof prev !== 'number' || typeof cur !== 'number' || typeof next !== 'number') continue;
    const t = times[i];
    if (!t) continue;
    // t ist Orts-Lokalzeit ohne Offset (timezone=auto). `new Date(t)` würde sie
    // als Browser-Lokalzeit interpretieren — der Vergleich gegen `nowMs`
    // (Date.now(), UTC) verschöbe sich dann um die Zeitzonen-Differenz und der
    // Vergangenheits-Filter griffe falsch. Stattdessen die Ziffern als UTC lesen
    // (Suffix 'Z') und den API-Offset abziehen → echter UTC-Zeitpunkt.
    const tMs = Date.parse(t + 'Z') - utcOffsetSeconds * 1000;
    if (Number.isFinite(tMs) && tMs < nowMs - 60 * 60 * 1000) continue;
    if (cur > prev && cur > next) {
      events.push({ time: t, height: cur, kind: 'high' });
    } else if (cur < prev && cur < next) {
      events.push({ time: t, height: cur, kind: 'low' });
    }
  }
  return events;
}

/** Wellen-Richtung (Grad) auf 8-Punkt-Windrose mappen. */
export type CompassDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export function compassDirection(degrees: number): CompassDirection {
  const d = ((degrees % 360) + 360) % 360;
  if (d < 22.5 || d >= 337.5) return 'N';
  if (d < 67.5) return 'NE';
  if (d < 112.5) return 'E';
  if (d < 157.5) return 'SE';
  if (d < 202.5) return 'S';
  if (d < 247.5) return 'SW';
  if (d < 292.5) return 'W';
  return 'NW';
}

/** Heuristik: ob am Standort sinnvolle Marine-Daten vorliegen. */
export function hasMarineData(snap: MarineSnapshot | null): boolean {
  if (!snap) return false;
  return snap.current.waveHeight !== null || snap.current.seaSurfaceTemperature !== null;
}

// ── Klima-Cache (TTL 30 Tage) ──────────────────────────────────────────────
// Klima-Aggregate ändern sich praktisch nicht — wir holen einmal pro Standort
// und Monat. TTL stoppt unnötige Open-Meteo-Last und unnötige Wartezeit beim
// App-Start, wenn der Nutzer den Klima-Tab gar nicht öffnet.

const CLIMATE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CLIMATE_START_YEAR = 1950;
const CLIMATE_END_YEAR = 2050;

export function loadCachedClimate(locationId: string): ClimateSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_CLIMATE_CACHE_PREFIX + locationId);
    if (!raw) return null;
    return JSON.parse(raw) as ClimateSnapshot;
  } catch {
    return null;
  }
}

function saveCachedClimate(locationId: string, snap: ClimateSnapshot): void {
  cacheWrite(climateCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-climate-snapshot-changed', { detail: { locationId } }),
  );
}

/** True, wenn der gecachte Snapshot noch innerhalb der 30-Tage-TTL liegt. */
export function isClimateFresh(snap: ClimateSnapshot | null): boolean {
  if (!snap) return false;
  return Date.now() - snap.fetchedAt < CLIMATE_CACHE_TTL_MS;
}

/**
 * Klimadaten für einen Standort holen — 1950–2050, drei Modelle, Tagesreihen
 * Temperatur-Mittel und Niederschlagssumme. Wird clientseitig zu Jahresmitteln
 * und -summen aggregiert, damit der Cache klein bleibt und das UI ohne
 * weitere Verarbeitung rendern kann.
 *
 * Antwortgröße: ~5–8 MB JSON, daher kein Polling — einmal pro Standort, Cache
 * 30 Tage. Aufrufer triggern dies nur wenn der Klima-Bereich erstmals geöffnet
 * wird oder der Cache abgelaufen ist.
 */
export async function fetchClimate(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<ClimateSnapshot> {
  const url = new URL(CLIMATE_URL);
  url.searchParams.set('latitude', latitude.toString());
  url.searchParams.set('longitude', longitude.toString());
  url.searchParams.set('start_date', `${CLIMATE_START_YEAR}-01-01`);
  url.searchParams.set('end_date', `${CLIMATE_END_YEAR}-12-31`);
  url.searchParams.set(
    'models',
    Object.values(CLIMATE_MODELS).join(','),
  );
  url.searchParams.set('daily', 'temperature_2m_mean,precipitation_sum');
  url.searchParams.set('timezone', 'auto');
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error('Climate HTTP ' + res.status);
  const data = await res.json();
  const times: string[] = data.daily?.time ?? [];

  const series: Record<ClimateScenario, ClimateYearPoint[]> = {
    optimistic: [],
    medium: [],
    pessimistic: [],
  };
  for (const scenario of Object.keys(CLIMATE_MODELS) as ClimateScenario[]) {
    const model = CLIMATE_MODELS[scenario];
    const tempKey = `temperature_2m_mean_${model}`;
    const precipKey = `precipitation_sum_${model}`;
    const temps: (number | null)[] = data.daily?.[tempKey] ?? [];
    const precips: (number | null)[] = data.daily?.[precipKey] ?? [];
    series[scenario] = aggregateClimateYearly(times, temps, precips);
  }

  return { fetchedAt: Date.now(), series };
}

/**
 * Tagesreihen zu Jahresaggregaten zusammenrechnen. Temperatur als Jahresmittel
 * (nur Tage mit Wert), Niederschlag als Jahressumme.
 */
function aggregateClimateYearly(
  times: string[],
  temps: (number | null)[],
  precips: (number | null)[],
): ClimateYearPoint[] {
  const byYear = new Map<number, { tSum: number; tCount: number; pSum: number }>();
  for (let i = 0; i < times.length; i++) {
    const iso = times[i];
    if (typeof iso !== 'string' || iso.length < 4) continue;
    const year = Number(iso.slice(0, 4));
    if (!Number.isFinite(year)) continue;
    let bucket = byYear.get(year);
    if (!bucket) {
      bucket = { tSum: 0, tCount: 0, pSum: 0 };
      byYear.set(year, bucket);
    }
    const t = temps[i];
    if (typeof t === 'number' && Number.isFinite(t)) {
      bucket.tSum += t;
      bucket.tCount += 1;
    }
    const p = precips[i];
    if (typeof p === 'number' && Number.isFinite(p)) {
      bucket.pSum += p;
    }
  }
  const out: ClimateYearPoint[] = [];
  for (const [year, bucket] of Array.from(byYear.entries()).sort(([a], [b]) => a - b)) {
    out.push({
      year,
      temperatureMean: bucket.tCount > 0 ? bucket.tSum / bucket.tCount : NaN,
      precipitationSum: bucket.pSum,
    });
  }
  return out;
}

/** Klima-Snapshot für einen Standort holen + cachen. */
export async function refreshClimate(loc: WeatherLocation): Promise<ClimateSnapshot> {
  const snap = await fetchClimate(loc.latitude, loc.longitude);
  saveCachedClimate(loc.id, snap);
  return snap;
}

/** Decade-Statistik: Durchschnittstemperatur über 10-Jahre-Fenster. */
export function climateDecadeAverages(
  series: ClimateYearPoint[],
): { startYear: number; temperatureMean: number; precipitationSum: number }[] {
  const out: { startYear: number; temperatureMean: number; precipitationSum: number }[] = [];
  for (let start = CLIMATE_START_YEAR; start <= CLIMATE_END_YEAR - 9; start += 10) {
    let tSum = 0;
    let tCount = 0;
    let pSum = 0;
    let pCount = 0;
    for (const p of series) {
      if (p.year < start || p.year >= start + 10) continue;
      if (Number.isFinite(p.temperatureMean)) {
        tSum += p.temperatureMean;
        tCount += 1;
      }
      if (Number.isFinite(p.precipitationSum)) {
        pSum += p.precipitationSum;
        pCount += 1;
      }
    }
    if (tCount === 0 && pCount === 0) continue;
    out.push({
      startYear: start,
      temperatureMean: tCount > 0 ? tSum / tCount : NaN,
      precipitationSum: pCount > 0 ? pSum : NaN,
    });
  }
  return out;
}


// ── European AQI Stufen ───────────────────────────────────────────────────
// Skala der European Environment Agency:
//   0–20  gut, 20–40 mäßig, 40–60 belastet, 60–80 schlecht, 80–100 sehr schlecht,
//   100+  extrem schlecht. Open-Meteo liefert genau diese Skala.

export type AqiLevel = 'good' | 'fair' | 'moderate' | 'poor' | 'veryPoor' | 'extremelyPoor';

export function aqiLevel(aqi: number): AqiLevel {
  if (aqi < 20) return 'good';
  if (aqi < 40) return 'fair';
  if (aqi < 60) return 'moderate';
  if (aqi < 80) return 'poor';
  if (aqi < 100) return 'veryPoor';
  return 'extremelyPoor';
}

// ── Pollen-Stufen ─────────────────────────────────────────────────────────
// EAACI-Schwellen für Gräser-/Baum-Pollen (grains/m³), pragmatisch auf alle
// Sorten angewandt: < 1 keine, < 10 niedrig, < 50 mäßig, < 100 hoch, ≥ 100 sehr hoch.
// Saison-Anzeige: nur Sorten mit dayMax ≥ 1 werden gezeigt — im Winter fallen
// Gras-Pollen so automatisch raus, Erle/Birke erscheinen sobald die Saison läuft.

export type PollenLevel = 'none' | 'low' | 'moderate' | 'high' | 'veryHigh';

export function pollenLevel(value: number): PollenLevel {
  if (value < 1) return 'none';
  if (value < 10) return 'low';
  if (value < 50) return 'moderate';
  if (value < 100) return 'high';
  return 'veryHigh';
}

/** Filter: nur Pollen-Sorten mit Saison (dayMax ≥ 1) in stabiler Reihenfolge. */
export function activePollen(snap: AirQualitySnapshot): { kind: PollenKind; current: number; dayMax: number }[] {
  return POLLEN_KINDS.flatMap((kind) => {
    const entry = snap.pollen[kind];
    if (!entry || entry.dayMax < 1) return [];
    return [{ kind, current: entry.current, dayMax: entry.dayMax }];
  });
}

// ── GPS ────────────────────────────────────────────────────────────────────

/** Browser-Geolocation einmalig abfragen. Wirft, wenn nicht erlaubt/verfügbar. */
/** Warum kein Standort kam — trägt den Grund bis in die Oberfläche (P14). */
export type LocationFailureReason =
  | 'permission-denied'
  | 'location-disabled'
  | 'no-provider'
  | 'no-fix'
  | 'timeout'
  | 'unavailable';

/** Fehlschlag MIT Grund. Ein „geht nicht" ohne Grund ist keine Antwort (P14). */
export class LocationError extends Error {
  constructor(readonly reason: LocationFailureReason) {
    super(reason);
    this.name = 'LocationError';
  }
}

/** Was wir vom Standort brauchen — bewusst weniger als `GeolocationPosition`. */
export interface AppPosition {
  coords: {
    latitude: number;
    longitude: number;
    /** Genauigkeitsradius in Metern, wenn bekannt. */
    accuracy: number | null;
  };
  timestamp: number;
}

/** i18n-Schlüssel zum Grund — damit der Nutzer liest, WER es auflösen kann. */
export function locationErrorKey(err: unknown): string {
  const reason = err instanceof LocationError ? err.reason : null;
  switch (reason) {
    case 'permission-denied':
      return 'weather.gpsErrorPermission';
    case 'location-disabled':
      return 'weather.gpsErrorDisabled';
    case 'no-provider':
    case 'no-fix':
      return 'weather.gpsErrorNoProvider';
    case 'timeout':
      return 'weather.gpsErrorTimeout';
    default:
      return 'weather.gpsError';
  }
}

/** Übersetzt den Browser-Fehlercode in unseren Grund. */
function reasonFromBrowser(err: GeolocationPositionError): LocationFailureReason {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'permission-denied';
    case err.POSITION_UNAVAILABLE:
      return 'no-fix';
    case err.TIMEOUT:
      return 'timeout';
    default:
      return 'unavailable';
  }
}

/**
 * Ungefähren Standort holen — nativ in der Android-Hülle, sonst über den Browser.
 *
 * In der Hülle geht es NICHT über `navigator.geolocation`: wry beantwortet die
 * Anfrage dort erst nach einer Prüfung, die den groben UND den genauen Standort
 * verlangt. Den genauen fragen wir aus Datenminimierung nie an (R6), also ist
 * die Prüfung immer falsch, also startet wry für jede Anfrage eine Berechtigungs-
 * Activity — die schiebt die WebView weg, die WebView stellt ihre Anfrage beim
 * Zurückkommen neu, und das im Kreis bis zum Timeout. Genau das steht im
 * Mitschnitt zu Support #108 (Build 677 wie Build 678, jeweils ~15 s ohne jede
 * Antwort). Der native Befehl umgeht diesen Zweig vollständig.
 */
export async function getCurrentPosition(source: 'weather' | 'diary' = 'weather'): Promise<AppPosition> {
  // 571 sensors-Sonde: Standort wird abgefragt — nur die Tatsache, NIE die
  // Koordinaten (die blieben sonst im Mitschnitt; Koordinaten sind Inhalt).
  logDiag('sensors', `location requested (${source})`);

  if (isNativeShell()) {
    try {
      const fix = await nativeGetLocation();
      logDiag('sensors', `location granted (${source}, nativ, alter=${Math.round((fix.ageMs ?? 0) / 1000)}s)`);
      return {
        coords: {
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracy: fix.accuracyMeters ?? null,
        },
        timestamp: Date.now() - (fix.ageMs ?? 0),
      };
    } catch (err) {
      if (!isMissingNativeCommand(err)) {
        const reason = String((err as { message?: unknown })?.message ?? err) as LocationFailureReason;
        logDiag('sensors', `location denied/failed (${source}, nativ: ${reason})`);
        throw new LocationError(reason);
      }
      // Ältere Hülle ohne den Befehl (Web-Teil aktualisiert sich von selbst, der
      // native nur über den Store). Dann bleibt nur der Browser-Weg — er hängt
      // dort zwar, aber ein stummes „geht nicht" wäre schlechter als der Versuch.
      logDiag('sensors', 'location: nativer Weg fehlt, Browser-Weg');
    }
  }

  if (!('geolocation' in navigator)) {
    logDiag('sensors', `location denied/failed (${source}: unavailable)`);
    throw new LocationError('unavailable');
  }

  return new Promise<AppPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        logDiag('sensors', `location granted (${source})`);
        resolve({
          coords: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? null,
          },
          timestamp: pos.timestamp,
        });
      },
      (err) => {
        const reason = reasonFromBrowser(err);
        logDiag('sensors', `location denied/failed (${source}: ${reason})`);
        reject(new LocationError(reason));
      },
      {
        enableHighAccuracy: false,
        timeout: 15_000,
        maximumAge: 5 * 60 * 1000,
      },
    );
  });
}

// ── Polling-Manager ────────────────────────────────────────────────────────
// 15-Minuten-Takt + sofort beim Aktivieren. Pausiert wenn Tab nicht sichtbar.

const POLL_INTERVAL_MS = 15 * 60 * 1000;

interface PollerState {
  timer: number | null;
  visibilityHandler: (() => void) | null;
  active: boolean;
}

const pollers = new Map<string, PollerState>();

/**
 * Polling für einen Standort starten. Sofort + alle 15 Minuten.
 * Idempotent: zweiter Start am selben Standort tut nichts.
 * Pausiert automatisch wenn die Seite nicht sichtbar ist.
 */
export function startPolling(locationId: string): void {
  if (pollers.has(locationId)) return;
  const state: PollerState = { timer: null, visibilityHandler: null, active: true };

  const tick = async () => {
    if (document.hidden) return;
    const loc = loadLocations().find((l) => l.id === locationId);
    if (!loc) return;
    try {
      await refreshLocation(loc);
    } catch (err) {
      console.warn('[weather] refresh failed', locationId, err);
    }
    try {
      await refreshAirQuality(loc);
    } catch (err) {
      // Air-Quality-Endpoint deckt nicht jede Region (entlegene See-/Polregionen) —
      // Fehler still mitloggen, aber nicht eskalieren.
      console.warn('[weather] air-quality refresh failed', locationId, err);
    }
    try {
      await refreshMarine(loc);
    } catch (err) {
      // Marine-Endpoint liefert für Binnenland einfach null-Werte; Netzfehler
      // hier still loggen, ohne den Tick zu kippen.
      console.warn('[weather] marine refresh failed', locationId, err);
    }
  };

  const startTimer = () => {
    if (state.timer != null) return;
    state.timer = window.setInterval(tick, POLL_INTERVAL_MS);
  };
  const stopTimer = () => {
    if (state.timer != null) {
      window.clearInterval(state.timer);
      state.timer = null;
    }
  };

  const onVisibility = () => {
    if (!state.active) return;
    if (document.hidden) {
      stopTimer();
    } else {
      void tick();
      startTimer();
    }
  };
  state.visibilityHandler = onVisibility;
  document.addEventListener('visibilitychange', onVisibility);

  pollers.set(locationId, state);
  void tick();
  startTimer();
}

export function stopPolling(locationId: string): void {
  const state = pollers.get(locationId);
  if (!state) return;
  state.active = false;
  if (state.timer != null) window.clearInterval(state.timer);
  if (state.visibilityHandler) document.removeEventListener('visibilitychange', state.visibilityHandler);
  pollers.delete(locationId);
}

export function stopAllPolling(): void {
  for (const id of Array.from(pollers.keys())) stopPolling(id);
}

/**
 * Beim App-Start einmal den aktuellen aktiven Standort an das native Widget
 * pushen (Aufgabe 1311). No-Op im Browser. Idempotent — kann mehrfach
 * gerufen werden.
 */
export function syncWeatherWidgetOnce(): void {
  pushWidgetActiveLocation();
}

// ── WMO-Wetter-Codes ───────────────────────────────────────────────────────
// https://open-meteo.com/en/docs — WMO Weather interpretation codes (WW)

export function weatherCodeLabel(code: number): string {
  if (code === 0) return 'Klar';
  if (code === 1) return 'Heiter';
  if (code === 2) return 'Wolkig';
  if (code === 3) return 'Bedeckt';
  if (code === 45 || code === 48) return 'Nebel';
  if (code >= 51 && code <= 57) return 'Nieselregen';
  if (code >= 61 && code <= 67) return 'Regen';
  if (code >= 71 && code <= 77) return 'Schnee';
  if (code >= 80 && code <= 82) return 'Regenschauer';
  if (code === 85 || code === 86) return 'Schneeschauer';
  if (code === 95) return 'Gewitter';
  if (code === 96 || code === 99) return 'Gewitter mit Hagel';
  return 'Wetter';
}

/**
 * Liefert einen Emoji als visuelle Wetter-Repräsentation.
 * Verwendung im UI als kleines Icon, das ohne zusätzliche Asset-Datei auskommt.
 * `isDay` schaltet zwischen Sonne/Mond für Klar/Heiter.
 */
// ── UV-Index ──────────────────────────────────────────────────────────────
// WHO/WMO-Skala: 0–2 niedrig, 3–5 mäßig, 6–7 hoch, 8–10 sehr hoch, 11+ extrem.

export type UvLevel = 'low' | 'moderate' | 'high' | 'veryHigh' | 'extreme';

export function uvIndexLevel(uv: number): UvLevel {
  if (uv < 3) return 'low';
  if (uv < 6) return 'moderate';
  if (uv < 8) return 'high';
  if (uv < 11) return 'veryHigh';
  return 'extreme';
}

// ── Mondphase ─────────────────────────────────────────────────────────────
// Open-Meteo liefert keine Mondphase mit; lokal aus dem Datum berechnet.
// Synodischer Monat 29.530588853 Tage, Referenz-Neumond 2000-01-06 18:14 UTC.

export type MoonPhase =
  | 'new'
  | 'waxingCrescent'
  | 'firstQuarter'
  | 'waxingGibbous'
  | 'full'
  | 'waningGibbous'
  | 'lastQuarter'
  | 'waningCrescent';

export function moonPhaseForDate(date: Date): { phase: MoonPhase; fraction: number } {
  const SYNODIC = 29.530588853;
  const REFERENCE = Date.UTC(2000, 0, 6, 18, 14, 0);
  const days = (date.getTime() - REFERENCE) / (24 * 60 * 60 * 1000);
  let fraction = (days % SYNODIC) / SYNODIC;
  if (fraction < 0) fraction += 1;
  let phase: MoonPhase;
  if (fraction < 0.0625) phase = 'new';
  else if (fraction < 0.1875) phase = 'waxingCrescent';
  else if (fraction < 0.3125) phase = 'firstQuarter';
  else if (fraction < 0.4375) phase = 'waxingGibbous';
  else if (fraction < 0.5625) phase = 'full';
  else if (fraction < 0.6875) phase = 'waningGibbous';
  else if (fraction < 0.8125) phase = 'lastQuarter';
  else if (fraction < 0.9375) phase = 'waningCrescent';
  else phase = 'new';
  return { phase, fraction };
}

export function moonPhaseEmoji(phase: MoonPhase): string {
  switch (phase) {
    case 'new':
      return '🌑';
    case 'waxingCrescent':
      return '🌒';
    case 'firstQuarter':
      return '🌓';
    case 'waxingGibbous':
      return '🌔';
    case 'full':
      return '🌕';
    case 'waningGibbous':
      return '🌖';
    case 'lastQuarter':
      return '🌗';
    case 'waningCrescent':
      return '🌘';
  }
}

export function weatherCodeEmoji(code: number, isDay = true): string {
  if (code === 0) return isDay ? '☀️' : '🌙';
  if (code === 1) return isDay ? '🌤️' : '🌙';
  if (code === 2) return '⛅';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 57) return '🌦️';
  if (code >= 61 && code <= 67) return '🌧️';
  if (code >= 71 && code <= 77) return '🌨️';
  if (code >= 80 && code <= 82) return '🌧️';
  if (code === 85 || code === 86) return '🌨️';
  if (code === 95) return '⛈️';
  if (code === 96 || code === 99) return '⛈️';
  return '🌡️';
}
