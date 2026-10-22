// Wetter-Lib (Aufgabe 1306)
// ─────────────────────────────────────────────────────────────────────────────
// Wetter von Open-Meteo, aber ÜBER UNSEREN SERVER (3025n): das Gerät fragt
// `/weather/<endpoint>` beim Aregoland-Server, der fragt Open-Meteo ohne die
// IP oder sonst etwas vom Gerät (signaling-server/weather-proxy.js). Open-Meteo
// sieht damit kein Gerät mehr — Leitbilder „In der EU betrieben" und „Keine
// Werbung, kein Tracking".
//
// Privacy-Linie:
//   - Standorte leben in localStorage. Heimstandort und von Hand gesuchte
//     Städte reisen Ende-zu-Ende verschlüsselt P2P zwischen den eigenen
//     Geräten (settings-sync.ts); kein Aregoland-Server dazwischen. Der
//     GPS-Eintrag bleibt auf dem Gerät.
//   - Eine Wetter-Anfrage verlässt das Gerät nur mit GROBEN Koordinaten
//     (`COORD_STEP`, auf das Raster des Wettermodells gerundet) — weder unser
//     Server noch Open-Meteo sieht den genauen Ort. Unser Server reicht die
//     Anfrage ohne IP und ohne Kennung weiter, hält die Antwort kurz im
//     Speicher und schreibt nichts darüber, wer gefragt hat; nginx gibt ihm
//     für diesen Pfad nicht einmal die Adresse des Geräts.
//   - Die genauen Koordinaten der gespeicherten Standorte liegen lokal: in
//     localStorage und nativ in SharedPreferences (für das Homescreen-Widget).
//     Zusätzlich wird die letzte Wetter-Antwort lokal gecached (für
//     Offline-Anzeige).

// Same reading as `spaces-api.ts`: empty in the web and the shells (same
// origin, the shells' fetch wrapper points it at the backend), set in dev.
const SERVER_BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

type WeatherEndpoint = 'forecast' | 'air-quality' | 'marine' | 'climate' | 'geocoding';

/**
 * How coarse a coordinate leaves the device, per endpoint: the grid of the
 * weather model behind it (forecast 1–2 km, marine ~5 km, air quality and
 * climate ~10 km). The server rounds the same way again
 * (`WEATHER_ENDPOINTS` in signaling-server/weather-proxy.js) — change both.
 */
export const COORD_STEP: Record<Exclude<WeatherEndpoint, 'geocoding'>, number> = {
  forecast: 0.02,
  'air-quality': 0.1,
  marine: 0.05,
  climate: 0.1,
};

/** A coordinate on the endpoint's grid, printed without float noise („50.12"). */
export function coarseCoord(value: number, step: number): string {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  const text = (Math.round(value / step) * step).toFixed(decimals);
  if (Number(text) === 0) return '0';
  return decimals > 0 ? text.replace(/\.?0+$/, '') : text;
}

function weatherUrl(endpoint: WeatherEndpoint): URL {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost';
  return new URL(`${SERVER_BASE}/weather/${endpoint}`, origin);
}

/** The place of a request, already coarse — the exact coordinate stays on the device. */
function setPlace(url: URL, endpoint: Exclude<WeatherEndpoint, 'geocoding'>, latitude: number, longitude: number): void {
  url.searchParams.set('latitude', coarseCoord(latitude, COORD_STEP[endpoint]));
  url.searchParams.set('longitude', coarseCoord(longitude, COORD_STEP[endpoint]));
}

import { dropLocal, placeLocal, readLocal, writeLocal, writeLocalBackground, localKey, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import i18n from '@/i18n/i18n';

export const STORAGE_LOCATIONS = localKey("aregoland_weather_locations", { travels: "pot", pot: "setting_weather_locations" });
/**
 * Removal markers (tombstones) of synced locations: `[{ id, removedAt }]`.
 * They travel with the location list so a city removed on one device does not
 * come back from a sibling that still has it.
 */
export const STORAGE_REMOVED = localKey("aregoland_weather_removed", { travels: "pot", pot: "setting_weather_locations" });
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
  nativeReverseGeocode,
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
  // The widget only reads name + coordinates. The native side keeps them only
  // while a widget is placed (WeatherWidgetProvider.saveLocation).
  nativeSetWeatherWidgetLocation(
    JSON.stringify({
      name: locationDisplayName(loc, (key) => i18n.t(key)),
      latitude: loc.latitude,
      longitude: loc.longitude,
    }),
  );
}

/** Standort-Eintrag im lokalen Speicher. */
export interface WeatherLocation {
  id: string;
  /**
   * Anzeige-Name (z.B. Stadt). The GPS entry holds the town the phone's own
   * lookup named (3526, {@link nameGpsLocation}) or nothing — then it is
   * „Mein Standort" in the UI language ({@link locationDisplayName}).
   */
  name: string;
  /** Kurzer Code für die Dashboard-Mini-Anzeige (z.B. Land/Region). */
  shortLabel?: string;
  kind: 'home' | 'manual' | 'gps';
  latitude: number;
  longitude: number;
  /** Zeitzone als IANA-String (z.B. 'Europe/Berlin'). Open-Meteo liefert das mit. */
  timezone?: string;
  /**
   * When this entry was last set (ms since epoch). Per-entry last-write-wins
   * for the device sync; entries from older builds have none (count as 0).
   */
  updatedAt?: number;
}

/** Display name of a location: a GPS entry without a looked-up town is „Mein Standort". */
export function locationDisplayName(loc: WeatherLocation, t: (key: string) => string): string {
  return loc.kind === 'gps' && !loc.name ? t('weather.gpsLocationName') : loc.name;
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
  /** Day (1) or night (0) per hour, for sun/moon emoji. */
  isDay: number[];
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
// Zweiter Open-Meteo-Endpoint (`/weather/air-quality`). Eigener Cache,
// eigener Snapshot, gleicher Polling-Tick — wird parallel zum Wetter geholt.

export type PollenKind =
  | 'alder'
  | 'birch'
  | 'grass'
  | 'mugwort'
  | 'olive'
  | 'ragweed';

/** null = the provider sent no value (shown as „—", never as 0 = „gut"). */
export interface AirQualityCurrent {
  europeanAqi: number | null;
  pm2_5: number | null;
  pm10: number | null;
  nitrogenDioxide: number | null;
  ozone: number | null;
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
// Dritter Open-Meteo-Endpoint (`/weather/marine`). Liefert Wellengang,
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
// Vierter Open-Meteo-Endpoint (`/weather/climate`). Liefert auf 10 km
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
    const raw = readLocal(weatherViewStorageKey(deviceId));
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
  dropLocal(weatherViewStorageKey(deviceId));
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
    const raw = readLocal(weatherHeaderHoursStorageKey(deviceId));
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
  /** Position in `snap.hourly.*` (for further per-hour values). */
  index: number;
  iso: string;
  weatherCode: number;
  temperature: number;
  precipitationProbability: number;
  isDay: boolean;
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
      index: i,
      iso,
      weatherCode: snap.hourly.weatherCode[i] ?? 0,
      temperature: snap.hourly.temperature[i] ?? 0,
      precipitationProbability: snap.hourly.precipitationProbability[i] ?? 0,
      isDay: (snap.hourly.isDay?.[i] ?? 1) === 1,
    });
  }
  return out;
}

/** Older than this, a snapshot is shown dimmed and with its date (3 h). */
export const WEATHER_STALE_AFTER_MS = 3 * 60 * 60 * 1000;

/** True when the snapshot is old enough that it must not pass as current. */
export function isSnapshotStale(snap: { fetchedAt: number }, now = Date.now()): boolean {
  return now - snap.fetchedAt > WEATHER_STALE_AFTER_MS;
}

/**
 * Today's date at the place (`YYYY-MM-DD`), from the snapshot's UTC offset —
 * not the device date (a place west of the device can still be on yesterday).
 */
export function placeToday(snap: WeatherSnapshot, now = Date.now()): string {
  const offset = typeof snap.utcOffsetSeconds === 'number' ? snap.utcOffsetSeconds : 0;
  return new Date(now + offset * 1000).toISOString().slice(0, 10);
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

/**
 * Read a cache entry and check its shape. A cache written by an older build
 * (missing a series, other field types) is dropped instead of crashing the
 * render; the next fetch writes a fresh one.
 */
function cacheRead<T>(key: LocalKey, isValid: (v: unknown) => v is T): T | null {
  let parsed: unknown;
  try {
    const raw = readLocal(key);
    if (!raw) return null;
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (isValid(parsed)) return parsed;
  dropLocal(key);
  return null;
}

const GPS_ID = 'gps';
const HOME_ID = 'home';
/** Upper bounds for received/stored entries (robustness, not a product limit). */
const MAX_LOCATIONS = 50;
const MAX_TEXT = 120;
const MAX_ID = 64;
const MAX_REMOVED = 100;
/** GPS coordinates are kept coarse (~1 km): only an approximate place was asked for. */
const GPS_DECIMALS = 2;

function cleanText(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, MAX_TEXT);
  return s.length > 0 ? s : undefined;
}

function isCoord(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
}

/**
 * Shape-check one stored or received location; null when unusable. Fixed ids
 * belong to their kind (`gps` ↔ gps, `home` ↔ home), so a received entry can
 * never collide with this device's own GPS entry.
 */
function sanitizeLocation(raw: unknown): WeatherLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : '';
  if (!id || id.length > MAX_ID) return null;
  const kind = r.kind;
  if (kind !== 'home' && kind !== 'manual' && kind !== 'gps') return null;
  if ((kind === 'gps') !== (id === GPS_ID)) return null;
  if ((kind === 'home') !== (id === HOME_ID)) return null;
  if (!isCoord(r.latitude, 90) || !isCoord(r.longitude, 180)) return null;
  // The GPS entry may be nameless (no town found); every other needs a name.
  const name = kind === 'gps' ? cleanText(r.name) ?? '' : cleanText(r.name);
  if (name === undefined) return null;
  const loc: WeatherLocation = { id, kind, name, latitude: r.latitude, longitude: r.longitude };
  const shortLabel = cleanText(r.shortLabel);
  if (shortLabel) loc.shortLabel = shortLabel;
  const timezone = cleanText(r.timezone);
  if (timezone) loc.timezone = timezone;
  if (typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0) {
    loc.updatedAt = r.updatedAt;
  }
  return loc;
}

/** Shape-checked list: broken elements and duplicate ids are skipped. */
function sanitizeLocations(raw: unknown, max = Infinity): WeatherLocation[] {
  if (!Array.isArray(raw)) return [];
  const out: WeatherLocation[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const loc = sanitizeLocation(item);
    if (!loc || seen.has(loc.id)) continue;
    seen.add(loc.id);
    out.push(loc);
    if (out.length >= max) break;
  }
  return out;
}

export function loadLocations(): WeatherLocation[] {
  try {
    const raw = readLocal(STORAGE_LOCATIONS);
    if (!raw) return [];
    return sanitizeLocations(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Store the list. `false` only when it lies nowhere — a list the full store
 * refused but the shelf caught is read back via `readLocal` and counts.
 */
function saveLocations(list: WeatherLocation[]): boolean {
  const ok = placeLocal(STORAGE_LOCATIONS, JSON.stringify(list)) !== 'nowhere';
  // Nothing changed when nothing landed — and the change event would make the
  // sync offer the unchanged list as new.
  if (!ok) return false;
  window.dispatchEvent(new CustomEvent('aregoland-weather-locations-changed'));
  pushWidgetActiveLocation();
  return true;
}

/** A removed synced location: its id and when it was removed (ms). */
export interface RemovedLocation {
  id: string;
  removedAt: number;
}

function sanitizeRemoved(raw: unknown): RemovedLocation[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, number>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { id, removedAt } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > MAX_ID || id === GPS_ID) continue;
    if (typeof removedAt !== 'number' || !Number.isFinite(removedAt) || removedAt <= 0) continue;
    byId.set(id, Math.max(byId.get(id) ?? 0, removedAt));
  }
  return canonicalRemoved(byId);
}

/** Deterministic order (newest first, then id) and cap — both sides serialise alike. */
function canonicalRemoved(byId: Map<string, number>): RemovedLocation[] {
  return Array.from(byId, ([id, removedAt]) => ({ id, removedAt }))
    .sort((a, b) => b.removedAt - a.removedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_REMOVED);
}

function loadRemoved(): RemovedLocation[] {
  try {
    const raw = readLocal(STORAGE_REMOVED);
    return raw ? sanitizeRemoved(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function saveRemoved(list: RemovedLocation[]): boolean {
  if (list.length === 0) {
    dropLocal(STORAGE_REMOVED);
    return true;
  }
  return placeLocal(STORAGE_REMOVED, JSON.stringify(list)) !== 'nowhere';
}

export function getActiveLocationId(): string | null {
  return readLocal(STORAGE_ACTIVE);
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

/**
 * Add a location. Returns `null` when the list could not be stored on this
 * device (store full or blocked) — the caller says so (`weather.saveFailed`)
 * instead of selecting an entry that is not there.
 */
export function addLocation(
  loc: Omit<WeatherLocation, 'id' | 'updatedAt'>,
): WeatherLocation | null {
  const list = loadLocations();
  let entry: WeatherLocation;
  let next: WeatherLocation[];
  if (loc.kind === 'gps') {
    // GPS-Eintrag immer nur einmal — neue Position überschreibt vorhandene.
    // Ohne Namen angelegt (den Ort sucht danach nameGpsLocation), Koordinaten grob.
    const factor = 10 ** GPS_DECIMALS;
    entry = {
      ...loc,
      id: GPS_ID,
      name: '',
      latitude: Math.round(loc.latitude * factor) / factor,
      longitude: Math.round(loc.longitude * factor) / factor,
    };
    next = [entry, ...list.filter((l) => l.kind !== 'gps')];
  } else if (loc.kind === 'home') {
    // Home-Eintrag ebenfalls nur einmal.
    entry = { ...loc, id: HOME_ID, updatedAt: Date.now() };
    next = [entry, ...list.filter((l) => l.kind !== 'home')];
  } else {
    entry = {
      ...loc,
      id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: Date.now(),
    };
    next = [...list, entry];
  }
  const checked = sanitizeLocation(entry);
  if (!checked) return null;
  // Feste ids (`gps`/`home`) werden wiederverwendet: den Cache der alten
  // Position leeren, sonst zeigt die Anzeige kurz das Wetter des alten Orts
  // unter dem neuen Namen, bis der erste Forecast durchläuft (Audit 103/3.6).
  if (checked.id === GPS_ID || checked.id === HOME_ID) clearLocationCaches(checked.id);
  // A re-added id is no longer removed.
  const removed = loadRemoved();
  if (removed.some((r) => r.id === checked.id)) {
    saveRemoved(removed.filter((r) => r.id !== checked.id));
  }
  if (!saveLocations(next.map((l) => (l.id === checked.id ? checked : l)))) return null;
  return checked;
}

/**
 * Name the GPS entry after the town the phone's own lookup finds (3526, Aras
 * 3526d: Android's Geocoder — on most phones Google's — not a list on our
 * server). The coordinate leaves the device to that lookup on the forecast's
 * coarse grid (~2 km), never more exact; the name stays on this device like the
 * entry. Where there is no lookup (browser, PC, an older shell) or it finds
 * nothing, the entry stays nameless and reads „Mein Standort". Returns the name
 * written, or null.
 */
export async function nameGpsLocation(entry: WeatherLocation, language: string): Promise<string | null> {
  if (entry.kind !== 'gps' || !isNativeShell()) return null;
  gpsNameTried.add(`${entry.latitude},${entry.longitude}`);
  let name: string | null = null;
  try {
    const answer = await nativeReverseGeocode(
      Number(coarseCoord(entry.latitude, COORD_STEP.forecast)),
      Number(coarseCoord(entry.longitude, COORD_STEP.forecast)),
      language,
    );
    name = cleanText(answer?.name) ?? null;
  } catch (err) {
    // An older shell lacks the command; any other failure keeps the default name too.
    if (!isMissingNativeCommand(err)) logDiag('sensors', 'place name lookup failed');
    return null;
  }
  logDiag('sensors', `place name lookup (${name ? 'found' : 'none'})`);
  if (!name) return null;
  // Write only onto the same position: a newer GPS fix in between keeps its own lookup.
  const list = loadLocations();
  const current = list.find((l) => l.id === GPS_ID);
  if (!current || current.latitude !== entry.latitude || current.longitude !== entry.longitude) return null;
  if (current.name === name) return name;
  return saveLocations(list.map((l) => (l.id === GPS_ID ? { ...l, name } : l))) ? name : null;
}

/** Positions this session already asked about — one lookup per position. */
const gpsNameTried = new Set<string>();

/**
 * A GPS entry from before 3526 (or one whose lookup found nothing) gets one
 * more try per position and session, when the weather screen opens.
 */
export function nameMissingGpsLocation(language: string): void {
  const gps = loadLocations().find((l) => l.kind === 'gps');
  if (!gps || gps.name) return;
  const key = `${gps.latitude},${gps.longitude}`;
  if (gpsNameTried.has(key)) return;
  gpsNameTried.add(key);
  void nameGpsLocation(gps, language);
}

/** Wetter-/Luft-/Marine-/Klima-Cache eines Standorts (per id) leeren. */
function clearLocationCaches(id: string): void {
  dropLocal(weatherCacheKey(id));
  dropLocal(airCacheKey(id));
  dropLocal(marineCacheKey(id));
  dropLocal(climateCacheKey(id));
}

/** Remove a location. Synced entries leave a removal marker for the other devices. */
export function removeLocation(id: string): boolean {
  const all = loadLocations();
  const target = all.find((l) => l.id === id);
  const list = all.filter((l) => l.id !== id);
  let ok = true;
  if (target && target.kind !== 'gps') {
    const byId = new Map(loadRemoved().map((r) => [r.id, r.removedAt] as const));
    byId.set(id, Date.now());
    // Marker first: the list change event makes the sync read both.
    ok = saveRemoved(canonicalRemoved(byId));
  }
  ok = saveLocations(list) && ok;
  stopPoller(id);
  clearLocationCaches(id);
  if (getActiveLocationId() === id) setActiveLocationId(list[0]?.id ?? null);
  return ok;
}

/** Same id, same coordinates — a fetch for `loc` may still be stored. */
function locationStillStands(loc: WeatherLocation): boolean {
  const cur = loadLocations().find((l) => l.id === loc.id);
  return !!cur && cur.latitude === loc.latitude && cur.longitude === loc.longitude;
}

// ── P2P-Geräte-Abgleich der Standorte (Aufgabe 483m) ─────────────────────────
// Heimstandort + manuell gesuchte Städte folgen dem Nutzer über seine Geräte —
// rein P2P über den device-sync-Kanal, OHNE Cloud-Pflicht (siehe settings-sync.ts).
// Der GPS-Eintrag (`kind: 'gps'`) ist gerätegebunden und wird bewusst NICHT
// synchronisiert (jedes Gerät hat seine eigene Position).
//
// Merge per entry, not per list: each entry carries its own `updatedAt`, and a
// removed entry leaves a marker (`removedAt`). Two devices that each add a city
// offline both keep both; a city removed on one device does not come back
// from a sibling that still lists it.

/** The synced value (wire format 2). Builds before it sent a bare array. */
export interface SyncedLocations {
  v: 2;
  locations: WeatherLocation[];
  removed: RemovedLocation[];
}

/** What this device offers to its siblings: everything except the GPS entry. */
export function syncedLocationsValue(): SyncedLocations {
  return {
    v: 2,
    locations: loadLocations().filter((l) => l.kind !== 'gps'),
    removed: loadRemoved(),
  };
}

/** Parse a received value (format 2 or a legacy bare array); null if unusable. */
export function parseSyncedLocations(
  value: unknown,
): { locations: WeatherLocation[]; removed: RemovedLocation[] } | null {
  const strip = (list: WeatherLocation[]) => list.filter((l) => l.kind !== 'gps');
  if (Array.isArray(value)) {
    return { locations: strip(sanitizeLocations(value, MAX_LOCATIONS)), removed: [] };
  }
  if (value && typeof value === 'object' && (value as { v?: unknown }).v === 2) {
    const v = value as { locations?: unknown; removed?: unknown };
    return {
      locations: strip(sanitizeLocations(v.locations, MAX_LOCATIONS)),
      removed: sanitizeRemoved(v.removed),
    };
  }
  return null;
}

/**
 * Merge two states entry by entry. Newer `updatedAt` wins per id (a tie goes
 * to `incoming`); a removal marker at least as new as an entry removes it.
 * Order: `incoming`'s order first, then entries only `local` has — so once a
 * device has everything, merging the same state again yields exactly it (no
 * ping-pong between devices).
 */
export function mergeSyncedLocations(
  local: { locations: WeatherLocation[]; removed: RemovedLocation[] },
  incoming: { locations: WeatherLocation[]; removed: RemovedLocation[] },
): { locations: WeatherLocation[]; removed: RemovedLocation[] } {
  const removedAt = new Map<string, number>();
  for (const r of [...local.removed, ...incoming.removed]) {
    removedAt.set(r.id, Math.max(removedAt.get(r.id) ?? 0, r.removedAt));
  }
  const localById = new Map(local.locations.map((l) => [l.id, l] as const));
  const incomingById = new Map(incoming.locations.map((l) => [l.id, l] as const));
  const order = [
    ...incoming.locations.map((l) => l.id),
    ...local.locations.map((l) => l.id).filter((id) => !incomingById.has(id)),
  ];
  const locations: WeatherLocation[] = [];
  for (const id of order) {
    const a = incomingById.get(id);
    const b = localById.get(id);
    const winner = a && b ? ((b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? b : a) : (a ?? b)!;
    const gone = removedAt.get(id);
    if (gone !== undefined && gone >= (winner.updatedAt ?? 0)) continue;
    // The entry is newer than its removal: it was added again.
    if (gone !== undefined) removedAt.delete(id);
    locations.push(winner);
  }
  return { locations, removed: canonicalRemoved(removedAt) };
}

/**
 * Vom Geräte-Abgleich empfangene Standorte anwenden, OHNE erneut zu broadcasten
 * (the engine's echo guard covers the change event; a merged result that
 * differs from what arrived is offered back on purpose — that is how both
 * devices converge). Der lokale GPS-Eintrag bleibt an seiner Stelle.
 *
 * Returns `false` when the result could not be stored on this device.
 */
export function internalApplySyncableLocations(value: unknown): boolean {
  const incoming = parseSyncedLocations(value);
  if (!incoming) return true; // nothing usable — nothing to store
  const all = loadLocations();
  const gpsIndex = all.findIndex((l) => l.kind === 'gps');
  const gps = gpsIndex >= 0 ? all[gpsIndex] : null;
  const localSynced = all.filter((l) => l.kind !== 'gps');
  const merged = mergeSyncedLocations({ locations: localSynced, removed: loadRemoved() }, incoming);

  // An entry that left, or got other coordinates (`home` moved), must not keep
  // showing the old place's weather from its cache.
  const after = new Map(merged.locations.map((l) => [l.id, l] as const));
  for (const old of localSynced) {
    const now = after.get(old.id);
    if (!now || now.latitude !== old.latitude || now.longitude !== old.longitude) {
      stopPoller(old.id);
      clearLocationCaches(old.id);
    }
  }

  const list = gps
    ? gpsIndex === 0 ? [gps, ...merged.locations] : [...merged.locations, gps]
    : merged.locations;
  // Markers first: the list's change event makes the sync read both.
  const removedOk = saveRemoved(merged.removed);
  const listOk = saveLocations(list);
  const activeId = getActiveLocationId();
  if (activeId && !list.some((l) => l.id === activeId)) setActiveLocationId(list[0]?.id ?? null);
  return listOk && removedOk;
}

// ── Cache ──────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const isArr = (v: unknown): v is unknown[] => Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number';
const isNumOrNull = (v: unknown): boolean => v === null || typeof v === 'number';

const FORECAST_CURRENT_FIELDS = [
  'temperature', 'windSpeed', 'weatherCode', 'uvIndex', 'humidity', 'precipitation',
  'cloudCover', 'apparentTemperature', 'surfacePressure', 'visibility', 'windDirection',
  'windGusts', 'dewPoint', 'cloudCoverLow', 'cloudCoverMid', 'cloudCoverHigh',
] as const;
const FORECAST_HOURLY_FIELDS = [
  'time', 'temperature', 'weatherCode', 'precipitationProbability', 'precipitation',
  'humidity', 'snowfall', 'isDay',
] as const;
const FORECAST_DAILY_FIELDS = [
  'time', 'weatherCode', 'temperatureMax', 'temperatureMin', 'precipitationProbabilityMax',
  'uvIndexMax', 'sunrise', 'sunset', 'precipitationSum', 'snowfallSum', 'sunshineDuration',
] as const;

function isWeatherSnapshot(v: unknown): v is WeatherSnapshot {
  if (!isObj(v) || !isNum(v.fetchedAt) || typeof v.timezone !== 'string' || !isNum(v.utcOffsetSeconds)) return false;
  const { current, hourly, daily } = v;
  if (!isObj(current) || !isObj(hourly) || !isObj(daily)) return false;
  if (typeof current.time !== 'string' || typeof current.isDay !== 'boolean') return false;
  return (
    FORECAST_CURRENT_FIELDS.every((k) => isNum(current[k])) &&
    FORECAST_HOURLY_FIELDS.every((k) => isArr(hourly[k])) &&
    FORECAST_DAILY_FIELDS.every((k) => isArr(daily[k]))
  );
}

export function loadCachedSnapshot(locationId: string): WeatherSnapshot | null {
  return cacheRead(weatherCacheKey(locationId), isWeatherSnapshot);
}

function saveCachedSnapshot(locationId: string, snap: WeatherSnapshot): void {
  cacheWrite(weatherCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-weather-snapshot-changed', { detail: { locationId } }),
  );
  // Wenn das gerade aktualisierte Standort der aktive ist, das native Widget
  // ebenfalls refreshen — es macht seinen eigenen Open-Meteo-Aufruf (gedrosselt,
  // siehe WeatherWidgetProvider), wir teilen ihm nur „neuer Datenstand" mit.
  if (locationId === getActiveLocationId()) {
    nativeRefreshWeatherWidget();
  }
}

// ── Open-Meteo API ─────────────────────────────────────────────────────────

/** Every Open-Meteo call gives up after this long (headers + body). */
const FETCH_TIMEOUT_MS = 15_000;
/** The climate answer is several MB — it gets more time on a slow line. */
const CLIMATE_FETCH_TIMEOUT_MS = 90_000;

/** A non-2xx answer from Open-Meteo; `status` 429 = rate limit. */
export class WeatherHttpError extends Error {
  constructor(readonly endpoint: string, readonly status: number) {
    super(`${endpoint} HTTP ${status}`);
    this.name = 'WeatherHttpError';
  }
}

/** True when Open-Meteo refused for too many requests (HTTP 429). */
export function isRateLimited(err: unknown): boolean {
  return err instanceof WeatherHttpError && err.status === 429;
}

/**
 * GET + JSON with a timeout. The caller's signal still aborts (then the error
 * is the caller's AbortError); the timeout aborts with a TimeoutError.
 */
async function fetchJson(
  endpoint: string,
  url: string,
  signal: AbortSignal | undefined,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new DOMException(`${endpoint} timed out`, 'TimeoutError')),
    timeoutMs,
  );
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal?.aborted) ctrl.abort(signal.reason);
  else signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new WeatherHttpError(endpoint, res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * PLZ oder Stadt suchen. Liefert bis zu 10 Treffer. `language` is the UI
 * language, so place names come back in it (not always German).
 */
export async function geocode(
  query: string,
  signal?: AbortSignal,
  language = 'en',
): Promise<GeocodingHit[]> {
  const url = weatherUrl('geocoding');
  url.searchParams.set('name', query);
  url.searchParams.set('count', '10');
  url.searchParams.set('language', language.split('-')[0].toLowerCase() || 'en');
  url.searchParams.set('format', 'json');
  const data = await fetchJson('Geocoding', url.toString(), signal);
  if (!Array.isArray(data?.results)) return [];
  return data.results
    .filter((r: any) => r && typeof r.name === 'string' && isCoord(r.latitude, 90) && isCoord(r.longitude, 180))
    .map((r: any) => ({
      name: r.name,
      country: typeof r.country === 'string' ? r.country : undefined,
      admin1: typeof r.admin1 === 'string' ? r.admin1 : undefined,
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: typeof r.timezone === 'string' ? r.timezone : undefined,
      postcodes: Array.isArray(r.postcodes) ? r.postcodes : undefined,
    }));
}

/** Aktuelles Wetter + Stunden- und Tages-Vorschau für einen Standort holen. */
async function fetchForecast(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<WeatherSnapshot> {
  const url = weatherUrl('forecast');
  setPlace(url, 'forecast', latitude, longitude);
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
    'temperature_2m,weather_code,precipitation_probability,precipitation,relative_humidity_2m,snowfall,is_day',
  );
  url.searchParams.set(
    'daily',
    'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunrise,sunset,precipitation_sum,snowfall_sum,sunshine_duration',
  );
  url.searchParams.set('forecast_days', '7');
  url.searchParams.set('timezone', 'auto');
  const data = await fetchJson('Forecast', url.toString(), signal);
  // An answer without current values is not cached as „0°, 0 hPa".
  if (!isObj(data?.current) || !isNum(data.current.temperature_2m) || !isNum(data.current.weather_code)) {
    throw new Error('Forecast without current values');
  }
  const num = (v: unknown): number => (isNum(v) && Number.isFinite(v) ? v : 0);
  const arr = (v: unknown): any[] => (isArr(v) ? v : []);
  const c = data.current;
  return {
    fetchedAt: Date.now(),
    timezone: typeof data.timezone === 'string' ? data.timezone : 'UTC',
    utcOffsetSeconds: num(data.utc_offset_seconds),
    current: {
      temperature: c.temperature_2m,
      windSpeed: num(c.wind_speed_10m),
      weatherCode: c.weather_code,
      time: typeof c.time === 'string' ? c.time : '',
      isDay: c.is_day === 1,
      uvIndex: num(c.uv_index),
      humidity: num(c.relative_humidity_2m),
      precipitation: num(c.precipitation),
      cloudCover: num(c.cloud_cover),
      apparentTemperature: num(c.apparent_temperature),
      surfacePressure: num(c.surface_pressure),
      visibility: num(c.visibility),
      windDirection: num(c.wind_direction_10m),
      windGusts: num(c.wind_gusts_10m),
      dewPoint: num(c.dew_point_2m),
      cloudCoverLow: num(c.cloud_cover_low),
      cloudCoverMid: num(c.cloud_cover_mid),
      cloudCoverHigh: num(c.cloud_cover_high),
    },
    hourly: {
      time: arr(data.hourly?.time),
      temperature: arr(data.hourly?.temperature_2m),
      weatherCode: arr(data.hourly?.weather_code),
      precipitationProbability: arr(data.hourly?.precipitation_probability),
      precipitation: arr(data.hourly?.precipitation),
      humidity: arr(data.hourly?.relative_humidity_2m),
      snowfall: arr(data.hourly?.snowfall),
      isDay: arr(data.hourly?.is_day),
    },
    daily: {
      time: arr(data.daily?.time),
      weatherCode: arr(data.daily?.weather_code),
      temperatureMax: arr(data.daily?.temperature_2m_max),
      temperatureMin: arr(data.daily?.temperature_2m_min),
      precipitationProbabilityMax: arr(data.daily?.precipitation_probability_max),
      uvIndexMax: arr(data.daily?.uv_index_max),
      sunrise: arr(data.daily?.sunrise),
      sunset: arr(data.daily?.sunset),
      precipitationSum: arr(data.daily?.precipitation_sum),
      snowfallSum: arr(data.daily?.snowfall_sum),
      sunshineDuration: arr(data.daily?.sunshine_duration),
    },
  };
}

/**
 * Standort aktualisieren — Forecast holen und cachen. Stored only if the
 * location still stands with the same coordinates: a fetch in flight while it
 * was removed or moved must not write the old place's data back.
 */
export async function refreshLocation(loc: WeatherLocation, signal?: AbortSignal): Promise<WeatherSnapshot> {
  const snap = await fetchForecast(loc.latitude, loc.longitude, signal);
  if (locationStillStands(loc)) saveCachedSnapshot(loc.id, snap);
  return snap;
}

// ── Air-Quality-Cache ──────────────────────────────────────────────────────

function isAirSnapshot(v: unknown): v is AirQualitySnapshot {
  if (!isObj(v) || !isNum(v.fetchedAt) || !isObj(v.current) || !isObj(v.pollen)) return false;
  const c = v.current;
  const p = v.pollen;
  return (
    ['europeanAqi', 'pm2_5', 'pm10', 'nitrogenDioxide', 'ozone'].every((k) => isNumOrNull(c[k])) &&
    POLLEN_KINDS.every((k) => isObj(p[k]) && isNum(p[k].current) && isNum(p[k].dayMax))
  );
}

export function loadCachedAirQuality(locationId: string): AirQualitySnapshot | null {
  return cacheRead(airCacheKey(locationId), isAirSnapshot);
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
 * Endpoint: Open-Meteo Air-Quality über `/weather/air-quality` — gleiche
 * Privacy-Linie wie der Forecast-Aufruf (über unseren Server, grob gerundet).
 */
async function fetchAirQuality(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<AirQualitySnapshot> {
  const url = weatherUrl('air-quality');
  setPlace(url, 'air-quality', latitude, longitude);
  url.searchParams.set('current', 'european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone');
  url.searchParams.set(
    'hourly',
    POLLEN_KINDS.map(pollenFieldName).join(','),
  );
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '1');
  const data = await fetchJson('Air-Quality', url.toString(), signal);
  if (!isObj(data?.current)) throw new Error('Air-Quality without current values');

  // Aus der Stunden-Reihe den aktuellen Wert (nächste Stunde ≤ now) und das
  // Tages-Maximum ableiten — die Saison-Logik unten wertet das Tages-Maximum aus.
  const hourly = data.hourly ?? {};
  const times: string[] = isArr(hourly.time) ? hourly.time : [];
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
    const series: (number | null)[] = isArr(hourly[pollenFieldName(kind)]) ? hourly[pollenFieldName(kind)] : [];
    const current = typeof series[currentIdx] === 'number' ? (series[currentIdx] as number) : 0;
    let dayMax = 0;
    for (const v of series) {
      if (typeof v === 'number' && v > dayMax) dayMax = v;
    }
    pollen[kind] = { current, dayMax };
  }

  const value = (v: unknown): number | null => (isNum(v) && Number.isFinite(v) ? v : null);
  return {
    fetchedAt: Date.now(),
    current: {
      europeanAqi: value(data.current.european_aqi),
      pm2_5: value(data.current.pm2_5),
      pm10: value(data.current.pm10),
      nitrogenDioxide: value(data.current.nitrogen_dioxide),
      ozone: value(data.current.ozone),
      time: typeof data.current.time === 'string' ? data.current.time : '',
    },
    pollen,
  };
}

/** Air-Quality für einen Standort holen + cachen (nur wenn der Ort noch steht). */
export async function refreshAirQuality(loc: WeatherLocation, signal?: AbortSignal): Promise<AirQualitySnapshot> {
  const snap = await fetchAirQuality(loc.latitude, loc.longitude, signal);
  if (locationStillStands(loc)) saveCachedAirQuality(loc.id, snap);
  return snap;
}

// ── Marine-Cache ───────────────────────────────────────────────────────────

const MARINE_CURRENT_FIELDS = [
  'waveHeight', 'waveDirection', 'wavePeriod', 'windWaveHeight', 'windWaveDirection',
  'windWavePeriod', 'swellWaveHeight', 'swellWaveDirection', 'swellWavePeriod',
  'seaSurfaceTemperature',
] as const;

function isMarineSnapshot(v: unknown): v is MarineSnapshot {
  if (!isObj(v) || !isNum(v.fetchedAt) || !isObj(v.current) || !isArr(v.tides)) return false;
  const c = v.current;
  return (
    MARINE_CURRENT_FIELDS.every((k) => isNumOrNull(c[k])) &&
    v.tides.every(
      (t) => isObj(t) && typeof t.time === 'string' && isNum(t.height) && (t.kind === 'high' || t.kind === 'low'),
    )
  );
}

export function loadCachedMarine(locationId: string): MarineSnapshot | null {
  return cacheRead(marineCacheKey(locationId), isMarineSnapshot);
}

function saveCachedMarine(locationId: string, snap: MarineSnapshot): void {
  cacheWrite(marineCacheKey(locationId), snap);
  window.dispatchEvent(
    new CustomEvent('aregoland-marine-snapshot-changed', { detail: { locationId } }),
  );
}

/**
 * Aktuellen Wellengang, Wassertemperatur und die nächsten Hoch-/Niedrigwasser
 * für einen Standort holen. Endpoint: `/weather/marine` (Open-Meteo Marine über unseren Server).
 * Für Binnenland-Koordinaten liefert die API null-Werte — der Aufrufer kann
 * anhand von waveHeight === null && seaSurfaceTemperature === null entscheiden,
 * die Sektion auszublenden.
 */
async function fetchMarine(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<MarineSnapshot> {
  const url = weatherUrl('marine');
  setPlace(url, 'marine', latitude, longitude);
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
  const data = await fetchJson('Marine', url.toString(), signal);
  // timezone=auto liefert die Stunden-Zeitstempel als Orts-Lokalzeit OHNE
  // Offset-Suffix. Den Offset der API mitnehmen, damit extractTideEvents die
  // Strings nicht fälschlich als Browser-Lokalzeit liest (siehe dort).
  const utcOffsetSeconds: number =
    typeof data?.utc_offset_seconds === 'number' ? data.utc_offset_seconds : 0;

  const cur = isObj(data?.current) ? data.current : {};
  const value = (v: unknown): number | null => (isNum(v) && Number.isFinite(v) ? v : null);
  const current: MarineCurrent = {
    waveHeight: value(cur.wave_height),
    waveDirection: value(cur.wave_direction),
    wavePeriod: value(cur.wave_period),
    windWaveHeight: value(cur.wind_wave_height),
    windWaveDirection: value(cur.wind_wave_direction),
    windWavePeriod: value(cur.wind_wave_period),
    swellWaveHeight: value(cur.swell_wave_height),
    swellWaveDirection: value(cur.swell_wave_direction),
    swellWavePeriod: value(cur.swell_wave_period),
    seaSurfaceTemperature: value(cur.sea_surface_temperature),
    time: typeof cur.time === 'string' ? cur.time : '',
  };

  const tides = extractTideEvents(
    isArr(data?.hourly?.time) ? data.hourly.time : [],
    isArr(data?.hourly?.sea_level_height_msl) ? data.hourly.sea_level_height_msl : [],
    utcOffsetSeconds,
  );

  return { fetchedAt: Date.now(), current, tides };
}

/** Marine-Daten holen + cachen (nur wenn der Ort noch steht). */
export async function refreshMarine(loc: WeatherLocation, signal?: AbortSignal): Promise<MarineSnapshot> {
  const snap = await fetchMarine(loc.latitude, loc.longitude, signal);
  if (locationStillStands(loc)) saveCachedMarine(loc.id, snap);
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

function isClimateSnapshot(v: unknown): v is ClimateSnapshot {
  if (!isObj(v) || !isNum(v.fetchedAt) || !isObj(v.series)) return false;
  const series = v.series;
  // NaN means are stored as null by JSON — both count as „no value".
  return (Object.keys(CLIMATE_MODELS) as ClimateScenario[]).every(
    (s) =>
      isArr(series[s]) &&
      (series[s] as unknown[]).every(
        (p) => isObj(p) && isNum(p.year) && isNumOrNull(p.temperatureMean) && isNumOrNull(p.precipitationSum),
      ),
  );
}

export function loadCachedClimate(locationId: string): ClimateSnapshot | null {
  return cacheRead(climateCacheKey(locationId), isClimateSnapshot);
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
 * 30 Tage. Aufrufer triggern dies nur wenn der Klima-Bereich vom Nutzer
 * geöffnet ist und der Cache fehlt oder abgelaufen ist. HTTP 429 (Open-Meteo's
 * free tier is rate-limited) arrives as {@link WeatherHttpError}; the screen
 * names it ({@link isRateLimited}).
 */
async function fetchClimate(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<ClimateSnapshot> {
  const url = weatherUrl('climate');
  setPlace(url, 'climate', latitude, longitude);
  url.searchParams.set('start_date', `${CLIMATE_START_YEAR}-01-01`);
  url.searchParams.set('end_date', `${CLIMATE_END_YEAR}-12-31`);
  url.searchParams.set(
    'models',
    Object.values(CLIMATE_MODELS).join(','),
  );
  url.searchParams.set('daily', 'temperature_2m_mean,precipitation_sum');
  url.searchParams.set('timezone', 'auto');
  const data = await fetchJson('Climate', url.toString(), signal, CLIMATE_FETCH_TIMEOUT_MS);
  const times: string[] = isArr(data?.daily?.time) ? data.daily.time : [];

  const series: Record<ClimateScenario, ClimateYearPoint[]> = {
    optimistic: [],
    medium: [],
    pessimistic: [],
  };
  for (const scenario of Object.keys(CLIMATE_MODELS) as ClimateScenario[]) {
    const model = CLIMATE_MODELS[scenario];
    const tempKey = `temperature_2m_mean_${model}`;
    const precipKey = `precipitation_sum_${model}`;
    const temps = (isArr(data.daily?.[tempKey]) ? data.daily[tempKey] : []) as (number | null)[];
    const precips = (isArr(data.daily?.[precipKey]) ? data.daily[precipKey] : []) as (number | null)[];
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

/** Klima-Snapshot für einen Standort holen + cachen (nur wenn der Ort noch steht). */
export async function refreshClimate(loc: WeatherLocation, signal?: AbortSignal): Promise<ClimateSnapshot> {
  const snap = await fetchClimate(loc.latitude, loc.longitude, signal);
  if (locationStillStands(loc)) saveCachedClimate(loc.id, snap);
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

/** Warum kein Standort kam — trägt den Grund bis in die Oberfläche (P14). */
export type LocationFailureReason =
  | 'permission-denied'
  | 'location-disabled'
  | 'no-provider'
  | 'no-fix'
  | 'timeout'
  | 'unavailable';

const NATIVE_REASONS = [
  'permission-denied',
  'location-disabled',
  'no-provider',
  'no-fix',
  'timeout',
] as const satisfies readonly LocationFailureReason[];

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
/** Browser-Geolocation einmalig abfragen. Wirft, wenn nicht erlaubt/verfügbar. */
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
        // Only the known reasons pass; free text (an exception message) becomes
        // `unavailable` and stays out of the diagnostic log.
        const said = String((err as { message?: unknown })?.message ?? err);
        const reason: LocationFailureReason = (NATIVE_REASONS as readonly string[]).includes(said)
          ? (said as LocationFailureReason)
          : 'unavailable';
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
// Only places that are on screen are polled: every caller holds the poller of
// the location it shows and releases it when that location changes or the
// view goes away — the last release stops it. A removed location stops its
// poller at once.

const POLL_INTERVAL_MS = 15 * 60 * 1000;
/** A tick skips the fetch when the cached forecast is younger than this. */
const POLL_MIN_AGE_MS = 5 * 60 * 1000;

interface PollerState {
  holders: number;
  timer: number | null;
  visibilityHandler: (() => void) | null;
}

const pollers = new Map<string, PollerState>();

function stopPoller(locationId: string): void {
  const state = pollers.get(locationId);
  if (!state) return;
  if (state.timer != null) window.clearInterval(state.timer);
  if (state.visibilityHandler) document.removeEventListener('visibilitychange', state.visibilityHandler);
  pollers.delete(locationId);
}

/**
 * Poll a location while the caller shows it: right away (unless
 * `immediate: false` or the cache is fresh) and every 15 minutes, paused while
 * the page is hidden. Returns the release function; call it when the caller
 * stops showing this location.
 */
export function startPolling(locationId: string, opts: { immediate?: boolean } = {}): () => void {
  let state = pollers.get(locationId);
  if (state) {
    state.holders += 1;
  } else {
    const own: PollerState = { holders: 1, timer: null, visibilityHandler: null };
    state = own;

    const tick = async () => {
      if (document.hidden || pollers.get(locationId) !== own) return;
      const loc = loadLocations().find((l) => l.id === locationId);
      if (!loc) {
        stopPoller(locationId);
        return;
      }
      const cached = loadCachedSnapshot(locationId);
      if (cached && Date.now() - cached.fetchedAt < POLL_MIN_AGE_MS) return;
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
      if (own.timer != null) return;
      own.timer = window.setInterval(() => void tick(), POLL_INTERVAL_MS);
    };
    const stopTimer = () => {
      if (own.timer != null) {
        window.clearInterval(own.timer);
        own.timer = null;
      }
    };

    const onVisibility = () => {
      if (pollers.get(locationId) !== own) return;
      if (document.hidden) {
        stopTimer();
      } else {
        // tick() skips when the cache is younger than POLL_MIN_AGE_MS.
        void tick();
        startTimer();
      }
    };
    own.visibilityHandler = onVisibility;
    document.addEventListener('visibilitychange', onVisibility);

    pollers.set(locationId, own);
    if (opts.immediate !== false) void tick();
    startTimer();
  }

  const held = state;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // A poller that was stopped (location removed) and started anew belongs
    // to other holders now.
    if (pollers.get(locationId) !== held) return;
    held.holders -= 1;
    if (held.holders <= 0) stopPoller(locationId);
  };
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

/**
 * i18n key of the WMO code group (`weather.code.*`). The screen translates it;
 * a fixed German label read German in every other language.
 */
export function weatherCodeLabelKey(code: number): string {
  if (code === 0) return 'weather.code.clear';
  if (code === 1) return 'weather.code.mainlyClear';
  if (code === 2) return 'weather.code.partlyCloudy';
  if (code === 3) return 'weather.code.overcast';
  if (code === 45 || code === 48) return 'weather.code.fog';
  if (code >= 51 && code <= 57) return 'weather.code.drizzle';
  if (code >= 61 && code <= 67) return 'weather.code.rain';
  if (code >= 71 && code <= 77) return 'weather.code.snow';
  if (code >= 80 && code <= 82) return 'weather.code.rainShowers';
  if (code === 85 || code === 86) return 'weather.code.snowShowers';
  if (code === 95) return 'weather.code.thunderstorm';
  if (code === 96 || code === 99) return 'weather.code.thunderstormHail';
  return 'weather.code.unknown';
}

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

/**
 * Liefert einen Emoji als visuelle Wetter-Repräsentation.
 * Verwendung im UI als kleines Icon, das ohne zusätzliche Asset-Datei auskommt.
 * `isDay` schaltet zwischen Sonne/Mond für Klar/Heiter.
 */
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
