import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Home, MapPin, Locate, Search, Trash2, X } from 'lucide-react';
import AppHeader from './AppHeader';
import {
  type WeatherLocation,
  type WeatherSnapshot,
  type GeocodingHit,
  type AirQualitySnapshot,
  type MarineSnapshot,
  type ClimateSnapshot,
  type ClimateScenario,
  loadLocations,
  saveLocations,
  getActiveLocationId,
  setActiveLocationId,
  addLocation,
  removeLocation,
  loadCachedSnapshot,
  refreshLocation,
  loadCachedAirQuality,
  refreshAirQuality,
  loadCachedMarine,
  refreshMarine,
  loadCachedClimate,
  refreshClimate,
  isClimateFresh,
  climateDecadeAverages,
  CLIMATE_MODELS,
  hasMarineData,
  compassDirection,
  geocode,
  getCurrentPosition,
  startPolling,
  stopAllPolling,
  weatherCodeLabel,
  weatherCodeEmoji,
  uvIndexLevel,
  moonPhaseForDate,
  moonPhaseEmoji,
  aqiLevel,
  pollenLevel,
  activePollen,
} from '@/app/lib/weather';

interface WeatherScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

function formatHour(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function formatTideTime(iso: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return time;
    const day = d.toLocaleDateString('de-DE', { weekday: 'short' });
    return `${day} ${time}`;
  } catch {
    return iso;
  }
}

function formatClock(iso: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

function formatWeekday(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('de-DE', { weekday: 'short' });
  } catch {
    return iso;
  }
}

function isToday(iso: string): boolean {
  try {
    const d = new Date(iso);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  } catch {
    return false;
  }
}

export default function WeatherScreen({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: WeatherScreenProps) {
  const { t } = useTranslation();
  const [locations, setLocations] = useState<WeatherLocation[]>(() => loadLocations());
  const [activeId, setActiveIdState] = useState<string | null>(() => getActiveLocationId());
  const [snapshot, setSnapshot] = useState<WeatherSnapshot | null>(null);
  const [airSnapshot, setAirSnapshot] = useState<AirQualitySnapshot | null>(null);
  const [airDetailOpen, setAirDetailOpen] = useState(false);
  const [marineSnapshot, setMarineSnapshot] = useState<MarineSnapshot | null>(null);
  const [marineDetailOpen, setMarineDetailOpen] = useState(false);
  const [climateSnapshot, setClimateSnapshot] = useState<ClimateSnapshot | null>(null);
  const [climateOpen, setClimateOpen] = useState(false);
  const [climateLoading, setClimateLoading] = useState(false);
  const [climateError, setClimateError] = useState<string | null>(null);
  const [climateScenario, setClimateScenario] = useState<ClimateScenario>('medium');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchKind, setSearchKind] = useState<'home' | 'manual'>('manual');
  const searchAbortRef = useRef<AbortController | null>(null);

  const active = useMemo(
    () => locations.find((l) => l.id === activeId) ?? locations[0] ?? null,
    [locations, activeId],
  );

  // Lokalen State mit Storage-Events synchron halten.
  useEffect(() => {
    const refresh = () => {
      setLocations(loadLocations());
      setActiveIdState(getActiveLocationId());
    };
    window.addEventListener('aregoland-weather-locations-changed', refresh);
    window.addEventListener('aregoland-weather-active-changed', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('aregoland-weather-locations-changed', refresh);
      window.removeEventListener('aregoland-weather-active-changed', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Snapshot für aktiven Standort laden — aus Cache und frisch.
  useEffect(() => {
    if (!active) {
      setSnapshot(null);
      setAirSnapshot(null);
      setMarineSnapshot(null);
      setClimateSnapshot(null);
      setClimateError(null);
      return;
    }
    const cached = loadCachedSnapshot(active.id);
    setSnapshot(cached);
    const cachedAir = loadCachedAirQuality(active.id);
    setAirSnapshot(cachedAir);
    const cachedMarine = loadCachedMarine(active.id);
    setMarineSnapshot(cachedMarine);
    const cachedClimate = loadCachedClimate(active.id);
    setClimateSnapshot(cachedClimate);
    setClimateError(null);
    setError(null);
    setLoading(true);
    refreshLocation(active)
      .then((snap) => setSnapshot(snap))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
    refreshAirQuality(active)
      .then((snap) => setAirSnapshot(snap))
      .catch((err) => console.warn('[weather] air-quality load failed', err));
    refreshMarine(active)
      .then((snap) => setMarineSnapshot(snap))
      .catch((err) => console.warn('[weather] marine load failed', err));
    startPolling(active.id);
    const onSnapshotChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === active.id) {
        const fresh = loadCachedSnapshot(active.id);
        if (fresh) setSnapshot(fresh);
      }
    };
    const onAirChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === active.id) {
        const fresh = loadCachedAirQuality(active.id);
        if (fresh) setAirSnapshot(fresh);
      }
    };
    const onMarineChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === active.id) {
        const fresh = loadCachedMarine(active.id);
        if (fresh) setMarineSnapshot(fresh);
      }
    };
    const onClimateChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === active.id) {
        const fresh = loadCachedClimate(active.id);
        if (fresh) setClimateSnapshot(fresh);
      }
    };
    window.addEventListener('aregoland-weather-snapshot-changed', onSnapshotChange);
    window.addEventListener('aregoland-air-snapshot-changed', onAirChange);
    window.addEventListener('aregoland-marine-snapshot-changed', onMarineChange);
    window.addEventListener('aregoland-climate-snapshot-changed', onClimateChange);
    return () => {
      window.removeEventListener('aregoland-weather-snapshot-changed', onSnapshotChange);
      window.removeEventListener('aregoland-air-snapshot-changed', onAirChange);
      window.removeEventListener('aregoland-marine-snapshot-changed', onMarineChange);
      window.removeEventListener('aregoland-climate-snapshot-changed', onClimateChange);
    };
  }, [active]);

  // Klima-Daten holen wenn die Sektion erstmals geöffnet wird und der Cache
  // leer/abgelaufen ist. Antwort ist groß (~5 MB), daher kein Polling, keine
  // Hintergrund-Vorab-Anfrage — explizit nutzergetriggert.
  useEffect(() => {
    if (!active || !climateOpen) return;
    if (climateLoading) return;
    if (isClimateFresh(climateSnapshot)) return;
    setClimateLoading(true);
    setClimateError(null);
    refreshClimate(active)
      .then((snap) => setClimateSnapshot(snap))
      .catch((err) => setClimateError(err instanceof Error ? err.message : String(err)))
      .finally(() => setClimateLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, climateOpen]);

  useEffect(() => () => stopAllPolling(), []);

  // Such-Eingabe mit Debounce.
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const handle = window.setTimeout(async () => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearching(true);
      try {
        const results = await geocode(searchQuery.trim(), ctrl.signal);
        setSearchResults(results);
      } catch (err) {
        if ((err as { name?: string }).name !== 'AbortError') {
          console.warn('[weather] geocode failed', err);
        }
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(handle);
  }, [searchQuery, searchOpen]);

  const openSearch = (kind: 'home' | 'manual') => {
    setSearchKind(kind);
    setSearchQuery('');
    setSearchResults([]);
    setSearchOpen(true);
  };

  const pickHit = (hit: GeocodingHit) => {
    const shortLabel = [hit.admin1, hit.country].filter(Boolean).join(', ') || undefined;
    const entry = addLocation({
      kind: searchKind,
      name: hit.name,
      shortLabel,
      latitude: hit.latitude,
      longitude: hit.longitude,
      timezone: hit.timezone,
    });
    setActiveLocationId(entry.id);
    setSearchOpen(false);
  };

  const useGps = async () => {
    try {
      const pos = await getCurrentPosition();
      const entry = addLocation({
        kind: 'gps',
        name: t('weather.gpsLocationName'),
        shortLabel: undefined,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
      setActiveLocationId(entry.id);
    } catch (err) {
      setError(t('weather.gpsError'));
      console.warn('[weather] gps failed', err);
    }
  };

  const handleRemove = (id: string) => {
    removeLocation(id);
    const remaining = loadLocations();
    setLocations(remaining);
    if (activeId === id) {
      setActiveIdState(remaining[0]?.id ?? null);
    }
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      <AppHeader
        title={t('weather.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        plus={{
          label: t('weather.addLocation'),
          menuContent: (
            <DropdownMenu.Content
              className="min-w-[220px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 z-50"
              sideOffset={8}
              align="center"
            >
              <DropdownMenu.Item
                onClick={() => openSearch('home')}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <Home size={18} />
                <span className="font-medium">{t('weather.chooseHome')}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onClick={() => openSearch('manual')}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <MapPin size={18} />
                <span className="font-medium">{t('weather.addByCity')}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                onClick={() => void useGps()}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <Locate size={18} />
                <span className="font-medium">{t('weather.useGps')}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          ),
        }}
        search={{
          onToggle: () => openSearch('manual'),
          active: false,
          label: t('weather.search'),
        }}
      />

      {/* Standort-Reiter */}
      {locations.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-4 py-3 border-b border-gray-800 shrink-0">
          {locations.map((loc) => {
            const isActive = active?.id === loc.id;
            const Icon = loc.kind === 'home' ? Home : loc.kind === 'gps' ? Locate : MapPin;
            return (
              <button
                key={loc.id}
                onClick={() => {
                  setActiveLocationId(loc.id);
                  setActiveIdState(loc.id);
                }}
                aria-pressed={isActive}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium whitespace-nowrap min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
                }`}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{loc.name}</span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemove(loc.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation();
                      e.preventDefault();
                      handleRemove(loc.id);
                    }
                  }}
                  aria-label={t('weather.removeLocation')}
                  className="opacity-60 hover:opacity-100 cursor-pointer p-0.5 rounded focus-visible:ring-2 focus-visible:ring-blue-300"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Detail-Anzeige */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        {!active && (
          <div className="max-w-md mx-auto text-center pt-12">
            <p className="text-6xl mb-4" aria-hidden="true">🌤️</p>
            <h2 className="text-xl font-bold text-gray-100 mb-2">{t('weather.empty.title')}</h2>
            <p className="text-sm text-gray-400 mb-6 leading-relaxed">{t('weather.empty.body')}</p>
            <div className="space-y-2">
              <button
                onClick={() => openSearch('home')}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Home size={18} aria-hidden="true" />
                {t('weather.chooseHome')}
              </button>
              <button
                onClick={() => openSearch('manual')}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-gray-800 hover:bg-gray-700 text-gray-100 rounded-xl min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <MapPin size={18} aria-hidden="true" />
                {t('weather.addByCity')}
              </button>
              <button
                onClick={() => void useGps()}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-gray-800 hover:bg-gray-700 text-gray-100 rounded-xl min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Locate size={18} aria-hidden="true" />
                {t('weather.useGps')}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-6 leading-relaxed">{t('weather.privacyNote')}</p>
          </div>
        )}

        {active && (
          <div className="max-w-md mx-auto">
            {error && (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                {error}
              </div>
            )}

            {/* Aktuelle Anzeige */}
            <section
              aria-label={t('weather.currentLabel', { name: active.name })}
              className="rounded-2xl bg-gradient-to-br from-blue-700/40 to-gray-800 border border-gray-700 p-6 mb-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-white truncate">{active.name}</h2>
                  {active.shortLabel && (
                    <p className="text-xs text-gray-400 truncate">{active.shortLabel}</p>
                  )}
                </div>
                <div
                  className="text-5xl shrink-0"
                  aria-hidden="true"
                >
                  {snapshot
                    ? weatherCodeEmoji(snapshot.current.weatherCode, snapshot.current.isDay)
                    : '…'}
                </div>
              </div>
              {snapshot ? (
                <>
                  <p className="text-5xl font-extrabold text-white mt-3">
                    {Math.round(snapshot.current.temperature)}°
                  </p>
                  <p className="text-sm text-gray-300 mt-1">
                    {weatherCodeLabel(snapshot.current.weatherCode)} ·{' '}
                    {t('weather.wind', { speed: Math.round(snapshot.current.windSpeed) })} ·{' '}
                    {t('weather.humidityValue', { percent: Math.round(snapshot.current.humidity) })}
                  </p>
                  {(() => {
                    const rainToday = snapshot.daily.precipitationSum[0] ?? 0;
                    const snowToday = snapshot.daily.snowfallSum[0] ?? 0;
                    if (rainToday < 0.1 && snowToday < 0.1) return null;
                    return (
                      <p className="text-sm text-blue-200 mt-1 flex items-center gap-3 flex-wrap">
                        {rainToday >= 0.1 && (
                          <span aria-label={t('weather.rainTodayAria')}>
                            <span aria-hidden="true">💧</span>{' '}
                            {t('weather.rainTodayValue', { mm: rainToday.toFixed(1) })}
                          </span>
                        )}
                        {snowToday >= 0.1 && (
                          <span aria-label={t('weather.snowTodayAria')}>
                            <span aria-hidden="true">❄️</span>{' '}
                            {t('weather.snowTodayValue', { cm: snowToday.toFixed(1) })}
                          </span>
                        )}
                      </p>
                    );
                  })()}
                  <p className="text-[10px] text-gray-500 mt-3">
                    {t('weather.lastUpdate', {
                      time: new Date(snapshot.fetchedAt).toLocaleTimeString('de-DE', {
                        hour: '2-digit',
                        minute: '2-digit',
                      }),
                    })}
                  </p>
                </>
              ) : (
                <p className="text-sm text-gray-400 mt-4">
                  {loading ? t('weather.loading') : t('weather.noData')}
                </p>
              )}
            </section>

            {/* UV-Index + Sonne + Mondphase */}
            {snapshot && (() => {
              const uvCurrent = snapshot.current.uvIndex;
              const uvToday = snapshot.daily.uvIndexMax[0];
              const uvShown = uvCurrent > 0 ? uvCurrent : (uvToday ?? 0);
              const uvLevel = uvIndexLevel(uvShown);
              const sunriseIso = snapshot.daily.sunrise[0];
              const sunsetIso = snapshot.daily.sunset[0];
              const moon = moonPhaseForDate(new Date());
              const uvBarPct = Math.min(100, Math.round((uvShown / 11) * 100));
              const uvBarColor =
                uvLevel === 'low'
                  ? 'bg-green-500'
                  : uvLevel === 'moderate'
                    ? 'bg-yellow-400'
                    : uvLevel === 'high'
                      ? 'bg-orange-500'
                      : uvLevel === 'veryHigh'
                        ? 'bg-red-500'
                        : 'bg-purple-500';
              return (
                <section
                  aria-label={t('weather.sunAndUv')}
                  className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-5 grid grid-cols-2 gap-4"
                >
                  <div className="col-span-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-gray-300 uppercase tracking-wide">
                        {t('weather.uvIndex')}
                      </span>
                      <span className="text-sm text-gray-200">
                        <span className="font-bold text-white">{uvShown.toFixed(1)}</span>{' '}
                        <span className="text-gray-300">· {t(`weather.uvLevel.${uvLevel}`)}</span>
                      </span>
                    </div>
                    <div
                      className="mt-2 h-1.5 w-full rounded-full bg-gray-700 overflow-hidden"
                      role="meter"
                      aria-valuenow={Math.round(uvShown)}
                      aria-valuemin={0}
                      aria-valuemax={11}
                      aria-label={t('weather.uvIndex')}
                    >
                      <div className={`h-full ${uvBarColor}`} style={{ width: `${uvBarPct}%` }} />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-2xl" aria-hidden="true">🌅</span>
                    <div className="min-w-0">
                      <p className="text-[11px] text-gray-400 leading-tight">{t('weather.sunrise')}</p>
                      <p className="text-sm font-semibold text-white leading-tight">
                        {formatClock(sunriseIso)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-2xl" aria-hidden="true">🌇</span>
                    <div className="min-w-0">
                      <p className="text-[11px] text-gray-400 leading-tight">{t('weather.sunset')}</p>
                      <p className="text-sm font-semibold text-white leading-tight">
                        {formatClock(sunsetIso)}
                      </p>
                    </div>
                  </div>

                  <div
                    className="col-span-2 flex items-center gap-2 pt-2 mt-1 border-t border-gray-700/60"
                    aria-label={t('weather.moonPhase')}
                  >
                    <span className="text-xl" aria-hidden="true">{moonPhaseEmoji(moon.phase)}</span>
                    <span className="text-xs text-gray-300">
                      {t('weather.moonPhase')} ·{' '}
                      <span className="text-gray-200">{t(`weather.moon.${moon.phase}`)}</span>
                    </span>
                  </div>

                  <div
                    className="col-span-2 flex items-center gap-2 pt-2 mt-1 border-t border-gray-700/60"
                    aria-label={t('weather.cloudCover')}
                  >
                    <span className="text-xl" aria-hidden="true">☁️</span>
                    <span className="text-xs text-gray-300">
                      {t('weather.cloudCover')} ·{' '}
                      <span className="text-gray-200 font-semibold">
                        {Math.round(snapshot.current.cloudCover)} %
                      </span>
                    </span>
                  </div>
                </section>
              );
            })()}

            {/* Weitere Werte — Open-Meteo-Detail-Felder (Aufgabe 1320) */}
            {snapshot && (() => {
              const cur = snapshot.current;
              const compass = compassDirection(cur.windDirection);
              const compassShort = t(`weather.compassShort.${compass}`);
              const visibilityKm = cur.visibility / 1000;
              const sunshineSeconds = snapshot.daily.sunshineDuration[0] ?? 0;
              const sunshineMinutesTotal = Math.round(sunshineSeconds / 60);
              const sunshineHours = Math.floor(sunshineMinutesTotal / 60);
              const sunshineMinutes = sunshineMinutesTotal % 60;
              const sunshineText =
                sunshineHours > 0
                  ? t('weather.sunshineDurationHours', { h: sunshineHours, min: sunshineMinutes })
                  : t('weather.sunshineDurationMinutes', { min: sunshineMinutesTotal });
              const cells: { icon: string; label: string; value: string }[] = [
                {
                  icon: '🌡️',
                  label: t('weather.apparentTemperature'),
                  value: t('weather.apparentTemperatureValue', { c: Math.round(cur.apparentTemperature) }),
                },
                {
                  icon: '🌬️',
                  label: t('weather.pressure'),
                  value: t('weather.pressureValue', { hpa: Math.round(cur.surfacePressure) }),
                },
                {
                  icon: '👁️',
                  label: t('weather.visibility'),
                  value:
                    visibilityKm >= 1
                      ? t('weather.visibilityValueKm', { km: visibilityKm.toFixed(visibilityKm >= 10 ? 0 : 1) })
                      : t('weather.visibilityValueM', { m: Math.round(cur.visibility) }),
                },
                {
                  icon: '🧭',
                  label: t('weather.windDirection'),
                  value: t('weather.windDirectionValue', {
                    deg: Math.round(cur.windDirection),
                    compass: compassShort,
                  }),
                },
                {
                  icon: '💨',
                  label: t('weather.windGusts'),
                  value: t('weather.windGustsValue', { kmh: Math.round(cur.windGusts) }),
                },
                {
                  icon: '💧',
                  label: t('weather.dewPoint'),
                  value: t('weather.dewPointValue', { c: Math.round(cur.dewPoint) }),
                },
                {
                  icon: '☀️',
                  label: t('weather.sunshineToday'),
                  value: sunshineText,
                },
                {
                  icon: '🌥️',
                  label: t('weather.cloudLayerLow'),
                  value: t('weather.cloudLayerValue', { percent: Math.round(cur.cloudCoverLow) }),
                },
                {
                  icon: '⛅',
                  label: t('weather.cloudLayerMid'),
                  value: t('weather.cloudLayerValue', { percent: Math.round(cur.cloudCoverMid) }),
                },
                {
                  icon: '☁️',
                  label: t('weather.cloudLayerHigh'),
                  value: t('weather.cloudLayerValue', { percent: Math.round(cur.cloudCoverHigh) }),
                },
              ];
              return (
                <section
                  aria-label={t('weather.detailsSection')}
                  className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-5"
                >
                  <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-3">
                    {t('weather.detailsSection')}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {cells.map((cell) => (
                      <div
                        key={cell.label}
                        className="flex items-center gap-2 rounded-xl bg-gray-900/50 border border-gray-700/60 px-3 py-2 min-h-[56px]"
                      >
                        <span className="text-xl shrink-0" aria-hidden="true">{cell.icon}</span>
                        <div className="min-w-0">
                          <p className="text-[10px] text-gray-400 leading-tight uppercase tracking-wide">
                            {cell.label}
                          </p>
                          <p className="text-sm font-semibold text-white leading-tight truncate">
                            {cell.value}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })()}

            {/* Luft — Luftqualität + Pollen (Aufgabe 1314) */}
            {airSnapshot && (() => {
              const aqi = airSnapshot.current.europeanAqi;
              const level = aqiLevel(aqi);
              const aqiBarPct = Math.min(100, Math.round((aqi / 100) * 100));
              const aqiBarColor =
                level === 'good'
                  ? 'bg-green-500'
                  : level === 'fair'
                    ? 'bg-lime-500'
                    : level === 'moderate'
                      ? 'bg-yellow-400'
                      : level === 'poor'
                        ? 'bg-orange-500'
                        : level === 'veryPoor'
                          ? 'bg-red-500'
                          : 'bg-purple-500';
              const pollen = activePollen(airSnapshot);
              return (
                <section
                  aria-label={t('weather.airSection')}
                  className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-5"
                >
                  <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-2">
                    {t('weather.airSection')}
                  </h3>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs text-gray-400">{t('weather.airQuality')}</span>
                    <span className="text-sm text-gray-200">
                      <span className="font-bold text-white">{Math.round(aqi)}</span>{' '}
                      <span className="text-gray-300">· {t(`weather.aqiLevel.${level}`)}</span>
                    </span>
                  </div>
                  <div
                    className="mt-2 h-1.5 w-full rounded-full bg-gray-700 overflow-hidden"
                    role="meter"
                    aria-valuenow={Math.round(aqi)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={t('weather.airQuality')}
                  >
                    <div className={`h-full ${aqiBarColor}`} style={{ width: `${aqiBarPct}%` }} />
                  </div>

                  <button
                    type="button"
                    onClick={() => setAirDetailOpen((v) => !v)}
                    aria-expanded={airDetailOpen}
                    aria-controls="weather-air-detail"
                    className="mt-3 flex items-center gap-1 text-xs text-blue-300 hover:text-blue-200 focus-visible:ring-2 focus-visible:ring-blue-500 rounded min-h-[44px]"
                  >
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className={`transition-transform ${airDetailOpen ? 'rotate-180' : ''}`}
                    />
                    {airDetailOpen ? t('weather.airDetailHide') : t('weather.airDetailShow')}
                  </button>

                  {airDetailOpen && (
                    <dl
                      id="weather-air-detail"
                      className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs"
                    >
                      <dt className="text-gray-400">{t('weather.pm25')}</dt>
                      <dd className="text-white text-right tabular-nums">
                        {airSnapshot.current.pm2_5.toFixed(1)} µg/m³
                      </dd>
                      <dt className="text-gray-400">{t('weather.pm10')}</dt>
                      <dd className="text-white text-right tabular-nums">
                        {airSnapshot.current.pm10.toFixed(1)} µg/m³
                      </dd>
                      <dt className="text-gray-400">{t('weather.no2')}</dt>
                      <dd className="text-white text-right tabular-nums">
                        {airSnapshot.current.nitrogenDioxide.toFixed(1)} µg/m³
                      </dd>
                      <dt className="text-gray-400">{t('weather.o3')}</dt>
                      <dd className="text-white text-right tabular-nums">
                        {airSnapshot.current.ozone.toFixed(1)} µg/m³
                      </dd>
                    </dl>
                  )}

                  {pollen.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-gray-700/60">
                      <p className="text-xs text-gray-400 mb-2">{t('weather.pollenTitle')}</p>
                      <ul className="space-y-1.5">
                        {pollen.map(({ kind, current, dayMax }) => {
                          const ref = Math.max(current, dayMax);
                          const lvl = pollenLevel(ref);
                          const lvlColor =
                            lvl === 'none'
                              ? 'bg-gray-500'
                              : lvl === 'low'
                                ? 'bg-green-500'
                                : lvl === 'moderate'
                                  ? 'bg-yellow-400'
                                  : lvl === 'high'
                                    ? 'bg-orange-500'
                                    : 'bg-red-500';
                          return (
                            <li key={kind} className="flex items-center gap-3 text-xs">
                              <span className="text-gray-200 w-20 shrink-0">
                                {t(`weather.pollen.${kind}`)}
                              </span>
                              <span className={`inline-block h-2 w-2 rounded-full ${lvlColor}`} aria-hidden="true" />
                              <span className="text-gray-300 flex-1">
                                {t(`weather.pollenLevel.${lvl}`)}
                              </span>
                              <span className="text-gray-400 tabular-nums shrink-0">
                                {Math.round(ref)} <span className="text-gray-500">g/m³</span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </section>
              );
            })()}

            {/* Wasser — Wellengang + Wassertemperatur + Gezeiten (Aufgabe 1316) */}
            {hasMarineData(marineSnapshot) && marineSnapshot && (() => {
              const m = marineSnapshot.current;
              const sst = m.seaSurfaceTemperature;
              const wave = m.waveHeight;
              const dir = m.waveDirection;
              const nextTides = marineSnapshot.tides.slice(0, 4);
              const hasWindWave = m.windWaveHeight !== null;
              const hasSwell = m.swellWaveHeight !== null;
              const hasDetail = hasWindWave || hasSwell;
              return (
                <section
                  aria-label={t('weather.waterSection')}
                  className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-5"
                >
                  <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-3 flex items-center gap-2">
                    <span aria-hidden="true">🌊</span>
                    {t('weather.waterSection')}
                  </h3>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    {wave !== null && (
                      <>
                        <dt className="text-gray-400">{t('weather.waveHeight')}</dt>
                        <dd className="text-white text-right tabular-nums">
                          {wave.toFixed(2)} m
                          {dir !== null && (
                            <span className="text-gray-400 ml-2">
                              {t(`weather.compass.${compassDirection(dir)}`)} ({Math.round(dir)}°)
                            </span>
                          )}
                        </dd>
                      </>
                    )}
                    {sst !== null && (
                      <>
                        <dt className="text-gray-400">{t('weather.seaSurfaceTemperature')}</dt>
                        <dd className="text-white text-right tabular-nums">{sst.toFixed(1)} °C</dd>
                      </>
                    )}
                  </dl>

                  {nextTides.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-gray-700/60">
                      <p className="text-xs text-gray-400 mb-2">{t('weather.tideTitle')}</p>
                      <ul className="space-y-1.5">
                        {nextTides.map((tide) => (
                          <li
                            key={tide.time + tide.kind}
                            className="flex items-center gap-3 text-xs"
                          >
                            <span aria-hidden="true">
                              {tide.kind === 'high' ? '🔼' : '🔽'}
                            </span>
                            <span className="text-gray-200 w-28 shrink-0">
                              {t(`weather.tide.${tide.kind}`)}
                            </span>
                            <span className="text-gray-300 tabular-nums flex-1">
                              {formatTideTime(tide.time)}
                            </span>
                            <span className="text-gray-400 tabular-nums shrink-0">
                              {tide.height >= 0 ? '+' : ''}
                              {tide.height.toFixed(2)} m
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {hasDetail && (
                    <>
                      <button
                        type="button"
                        onClick={() => setMarineDetailOpen((v) => !v)}
                        aria-expanded={marineDetailOpen}
                        aria-controls="weather-marine-detail"
                        className="mt-3 flex items-center gap-1 text-xs text-blue-300 hover:text-blue-200 focus-visible:ring-2 focus-visible:ring-blue-500 rounded min-h-[44px]"
                      >
                        <ChevronDown
                          size={14}
                          aria-hidden="true"
                          className={`transition-transform ${marineDetailOpen ? 'rotate-180' : ''}`}
                        />
                        {marineDetailOpen ? t('weather.waterDetailHide') : t('weather.waterDetailShow')}
                      </button>
                      {marineDetailOpen && (
                        <div
                          id="weather-marine-detail"
                          className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs"
                        >
                          {hasWindWave && (
                            <>
                              <span className="col-span-2 text-gray-400 mt-1">
                                {t('weather.windWaves')}
                              </span>
                              <span className="text-gray-400 pl-3">{t('weather.waveHeight')}</span>
                              <span className="text-white text-right tabular-nums">
                                {(m.windWaveHeight ?? 0).toFixed(2)} m
                              </span>
                              {m.windWaveDirection !== null && (
                                <>
                                  <span className="text-gray-400 pl-3">{t('weather.waveDirection')}</span>
                                  <span className="text-white text-right tabular-nums">
                                    {t(`weather.compass.${compassDirection(m.windWaveDirection)}`)}{' '}
                                    ({Math.round(m.windWaveDirection)}°)
                                  </span>
                                </>
                              )}
                              {m.windWavePeriod !== null && (
                                <>
                                  <span className="text-gray-400 pl-3">{t('weather.wavePeriod')}</span>
                                  <span className="text-white text-right tabular-nums">
                                    {m.windWavePeriod.toFixed(1)} s
                                  </span>
                                </>
                              )}
                            </>
                          )}
                          {hasSwell && (
                            <>
                              <span className="col-span-2 text-gray-400 mt-2">
                                {t('weather.swellWaves')}
                              </span>
                              <span className="text-gray-400 pl-3">{t('weather.waveHeight')}</span>
                              <span className="text-white text-right tabular-nums">
                                {(m.swellWaveHeight ?? 0).toFixed(2)} m
                              </span>
                              {m.swellWaveDirection !== null && (
                                <>
                                  <span className="text-gray-400 pl-3">{t('weather.waveDirection')}</span>
                                  <span className="text-white text-right tabular-nums">
                                    {t(`weather.compass.${compassDirection(m.swellWaveDirection)}`)}{' '}
                                    ({Math.round(m.swellWaveDirection)}°)
                                  </span>
                                </>
                              )}
                              {m.swellWavePeriod !== null && (
                                <>
                                  <span className="text-gray-400 pl-3">{t('weather.wavePeriod')}</span>
                                  <span className="text-white text-right tabular-nums">
                                    {m.swellWavePeriod.toFixed(1)} s
                                  </span>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </section>
              );
            })()}

            {/* Heute Stunden-Verlauf */}
            {snapshot && snapshot.hourly.time.length > 0 && (
              <section aria-label={t('weather.hourly')} className="mb-5">
                <h3 className="text-sm font-semibold text-gray-300 mb-2 px-1">
                  {t('weather.hourly')}
                </h3>
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {(() => {
                    const now = Date.now();
                    const items: { idx: number; iso: string }[] = [];
                    for (let i = 0; i < snapshot.hourly.time.length; i++) {
                      const iso = snapshot.hourly.time[i];
                      const t = new Date(iso).getTime();
                      if (t < now - 60 * 60 * 1000) continue;
                      items.push({ idx: i, iso });
                      if (items.length >= 24) break;
                    }
                    return items.map(({ idx, iso }) => {
                      const prob = snapshot.hourly.precipitationProbability[idx] ?? 0;
                      const rainMm = snapshot.hourly.precipitation[idx] ?? 0;
                      const snowCm = snapshot.hourly.snowfall[idx] ?? 0;
                      return (
                        <div
                          key={iso}
                          className="flex flex-col items-center gap-1 px-3 py-2 rounded-xl bg-gray-800/60 min-w-[64px] shrink-0"
                        >
                          <span className="text-[11px] text-gray-400">{formatHour(iso)}</span>
                          <span className="text-xl" aria-hidden="true">
                            {weatherCodeEmoji(snapshot.hourly.weatherCode[idx] ?? 0)}
                          </span>
                          <span className="text-sm font-semibold text-white">
                            {Math.round(snapshot.hourly.temperature[idx] ?? 0)}°
                          </span>
                          {prob >= 10 && (
                            <span
                              className="text-[10px] text-blue-300 flex items-center gap-0.5"
                              aria-label={t('weather.rainProbAria', { percent: prob })}
                            >
                              <span aria-hidden="true">💧</span>
                              {prob}%
                            </span>
                          )}
                          {rainMm >= 0.1 && (
                            <span
                              className="text-[10px] text-blue-200 tabular-nums"
                              aria-label={t('weather.rainAmountAria', { mm: rainMm.toFixed(1) })}
                            >
                              {rainMm.toFixed(1)} mm
                            </span>
                          )}
                          {snowCm >= 0.1 && (
                            <span
                              className="text-[10px] text-sky-200 tabular-nums flex items-center gap-0.5"
                              aria-label={t('weather.snowAmountAria', { cm: snowCm.toFixed(1) })}
                            >
                              <span aria-hidden="true">❄️</span>
                              {snowCm.toFixed(1)} cm
                            </span>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </section>
            )}

            {/* Wochenvorschau */}
            {snapshot && snapshot.daily.time.length > 0 && (
              <section aria-label={t('weather.weekly')}>
                <h3 className="text-sm font-semibold text-gray-300 mb-2 px-1">
                  {t('weather.weekly')}
                </h3>
                <div className="rounded-2xl bg-gray-800/60 border border-gray-700 divide-y divide-gray-700/70">
                  {snapshot.daily.time.map((iso, idx) => (
                    <div key={iso} className="flex items-center gap-3 px-4 py-3">
                      <span className="text-sm font-medium text-gray-200 w-16 shrink-0">
                        {isToday(iso) ? t('weather.today') : formatWeekday(iso)}
                      </span>
                      <span className="text-xl shrink-0" aria-hidden="true">
                        {weatherCodeEmoji(snapshot.daily.weatherCode[idx] ?? 0)}
                      </span>
                      <span className="flex-1 text-xs text-gray-400 truncate">
                        {weatherCodeLabel(snapshot.daily.weatherCode[idx] ?? 0)}
                      </span>
                      {(snapshot.daily.precipitationProbabilityMax[idx] ?? 0) >= 10 && (
                        <span className="text-xs text-blue-300 shrink-0">
                          {snapshot.daily.precipitationProbabilityMax[idx]}%
                        </span>
                      )}
                      <span className="text-sm font-semibold text-gray-300 shrink-0 w-12 text-right">
                        {Math.round(snapshot.daily.temperatureMin[idx] ?? 0)}°
                      </span>
                      <span className="text-sm font-semibold text-white shrink-0 w-12 text-right">
                        {Math.round(snapshot.daily.temperatureMax[idx] ?? 0)}°
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Klima — Vergangenheit + Zukunft (Aufgabe 1317) */}
            <section
              aria-label={t('weather.climateSection')}
              className="mt-6 rounded-2xl bg-gray-800/60 border border-gray-700 p-4"
            >
              <button
                type="button"
                onClick={() => setClimateOpen((v) => !v)}
                aria-expanded={climateOpen}
                aria-controls="weather-climate-detail"
                className="w-full flex items-center justify-between gap-3 text-left min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
              >
                <div>
                  <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide flex items-center gap-2">
                    <span aria-hidden="true">🌍</span>
                    {t('weather.climateSection')}
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-0.5">{t('weather.climateIntro')}</p>
                </div>
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className={`shrink-0 text-gray-400 transition-transform ${climateOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {climateOpen && (
                <div id="weather-climate-detail" className="mt-4 space-y-5">
                  {climateLoading && !climateSnapshot && (
                    <p className="text-sm text-gray-400">{t('weather.climateLoading')}</p>
                  )}
                  {climateError && !climateSnapshot && (
                    <p className="text-sm text-red-300">
                      {t('weather.climateError')}: {climateError}
                    </p>
                  )}
                  {climateSnapshot && (
                    <ClimateBody
                      snapshot={climateSnapshot}
                      scenario={climateScenario}
                      onScenarioChange={setClimateScenario}
                    />
                  )}
                </div>
              )}
            </section>

            <footer className="mt-6 pt-4 border-t border-gray-800 text-center">
              <p className="text-[11px] text-gray-500 leading-relaxed">
                <a
                  href="https://open-meteo.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-gray-300 underline underline-offset-2 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                >
                  {t('weather.sourceLink')}
                </a>{' '}
                · {t('weather.sourceNote')}
              </p>
            </footer>
          </div>
        )}
      </div>

      {/* Such-Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 bg-black/70 z-50 flex items-start justify-center p-4 pt-16"
          role="dialog"
          aria-modal="true"
          aria-labelledby="weather-search-title"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="bg-gray-900 rounded-2xl shadow-2xl border border-gray-700 max-w-md w-full max-h-[80vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-800">
              <Search size={18} className="text-gray-400 shrink-0" aria-hidden="true" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('weather.searchPlaceholder')}
                aria-label={t('weather.searchPlaceholder')}
                className="flex-1 bg-transparent text-white placeholder-gray-500 outline-none text-sm"
              />
              <button
                onClick={() => setSearchOpen(false)}
                aria-label={t('common.close')}
                className="p-1 rounded-full text-gray-400 hover:text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <h2 id="weather-search-title" className="sr-only">
              {t('weather.searchTitle')}
            </h2>
            <div className="flex-1 overflow-y-auto">
              {searching && (
                <p className="px-4 py-6 text-sm text-gray-400">{t('weather.searching')}</p>
              )}
              {!searching && searchQuery.trim() && searchResults.length === 0 && (
                <p className="px-4 py-6 text-sm text-gray-400">{t('weather.noMatches')}</p>
              )}
              {searchResults.map((hit, idx) => {
                const sub = [hit.admin1, hit.country].filter(Boolean).join(', ');
                return (
                  <button
                    key={`${hit.latitude}-${hit.longitude}-${idx}`}
                    onClick={() => pickHit(hit)}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-800 text-left transition-colors focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <MapPin size={16} className="text-gray-500 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-100 truncate">{hit.name}</p>
                      {sub && <p className="text-xs text-gray-400 truncate">{sub}</p>}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="px-4 py-2 text-[10px] text-gray-500 border-t border-gray-800">
              {t('weather.searchSourceNote')}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// Hilfs-API für andere Module (z.B. Dashboard-Mini-Anzeige): die Liste ist
// hier nicht relevant; wir re-exportieren nichts, damit der Bundle-Pfad klein
// bleibt. Konsumenten ziehen die Lib-Helfer direkt aus '@/app/lib/weather'.
export { saveLocations };

// ── Klima-Sub-Komponente ───────────────────────────────────────────────────
// Drei Mini-Diagramme: historische Dekaden-Temperatur, Niederschlags-Trend,
// Zukunfts-Szenarien. SVG-Eigenbau — keine Recharts/Chart.js-Dependency, damit
// das Bundle klein bleibt. Skala und Achsen werden pro Diagramm berechnet.

const CLIMATE_SCENARIOS: ClimateScenario[] = ['optimistic', 'medium', 'pessimistic'];

interface ClimateBodyProps {
  snapshot: ClimateSnapshot;
  scenario: ClimateScenario;
  onScenarioChange: (s: ClimateScenario) => void;
}

function ClimateBody({ snapshot, scenario, onScenarioChange }: ClimateBodyProps) {
  const { t } = useTranslation();
  const series = snapshot.series[scenario];
  const decades = useMemo(() => climateDecadeAverages(series), [series]);
  const past = useMemo(() => decades.filter((d) => d.startYear < 2020), [decades]);
  const future = useMemo(() => decades.filter((d) => d.startYear >= 2010), [decades]);
  const dec1980 = past.find((d) => d.startYear === 1980);
  const dec2010 = past.find((d) => d.startYear === 2010);

  return (
    <>
      {/* Vergangenheit — Dekaden-Vergleich Temperatur */}
      <div>
        <h4 className="text-xs font-semibold text-gray-200 mb-1">
          {t('weather.climateHistoryTitle')}
        </h4>
        {dec1980 && dec2010 && (
          <p className="text-xs text-gray-300 mb-2">
            {t('weather.climateHistoryNote', {
              from: dec1980.temperatureMean.toFixed(1),
              to: dec2010.temperatureMean.toFixed(1),
              delta: (dec2010.temperatureMean - dec1980.temperatureMean).toFixed(1),
            })}
          </p>
        )}
        <ClimateLineChart
          points={past.map((d) => ({ x: d.startYear, y: d.temperatureMean }))}
          unit="°C"
          color="#fb923c"
          ariaLabel={t('weather.climateHistoryTitle')}
        />
      </div>

      {/* Niederschlag */}
      <div>
        <h4 className="text-xs font-semibold text-gray-200 mb-1">
          {t('weather.climatePrecipTitle')}
        </h4>
        <ClimateLineChart
          points={past.map((d) => ({ x: d.startYear, y: d.precipitationSum / 10 }))}
          unit="mm"
          color="#60a5fa"
          ariaLabel={t('weather.climatePrecipTitle')}
        />
      </div>

      {/* Zukunft — Szenario-Picker + Linie */}
      <div>
        <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
          <h4 className="text-xs font-semibold text-gray-200">{t('weather.climateFutureTitle')}</h4>
          <div role="radiogroup" aria-label={t('weather.climateScenarioGroup')} className="flex gap-1">
            {CLIMATE_SCENARIOS.map((s) => {
              const active = scenario === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onScenarioChange(s)}
                  className={`px-2 py-1 rounded text-[11px] font-medium min-h-[28px] focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
                  }`}
                >
                  {t(`weather.climateScenarios.${s}`)}
                </button>
              );
            })}
          </div>
        </div>
        <ClimateLineChart
          points={future.map((d) => ({ x: d.startYear, y: d.temperatureMean }))}
          unit="°C"
          color="#f87171"
          ariaLabel={t('weather.climateFutureTitle')}
          highlightFrom={2020}
        />
        <p className="text-[10px] text-gray-500 mt-2 leading-relaxed">
          {t('weather.climateScenarioModelsNote', {
            model: CLIMATE_MODELS[scenario],
          })}
        </p>
      </div>
    </>
  );
}

interface ChartPoint {
  x: number;
  y: number;
}

interface ChartProps {
  points: ChartPoint[];
  unit: string;
  color: string;
  ariaLabel: string;
  highlightFrom?: number;
}

function ClimateLineChart({ points, unit, color, ariaLabel, highlightFrom }: ChartProps) {
  const valid = points.filter((p) => Number.isFinite(p.y));
  if (valid.length < 2) {
    return (
      <p className="text-xs text-gray-500 italic">
        — keine Daten —
      </p>
    );
  }
  const w = 320;
  const h = 110;
  const padL = 32;
  const padR = 8;
  const padT = 8;
  const padB = 22;
  const xs = valid.map((p) => p.x);
  const ys = valid.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const yRange = yMax - yMin || 1;
  const yPad = yRange * 0.1;
  const yLo = yMin - yPad;
  const yHi = yMax + yPad;

  const toX = (x: number) =>
    padL + ((x - xMin) / Math.max(1, xMax - xMin)) * (w - padL - padR);
  const toY = (y: number) =>
    padT + (1 - (y - yLo) / (yHi - yLo)) * (h - padT - padB);

  const d = valid.map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.x).toFixed(1)},${toY(p.y).toFixed(1)}`).join(' ');

  const yTicks = [yLo, (yLo + yHi) / 2, yHi];
  const xTicks: number[] = [];
  for (const x of xs) {
    if (xTicks.length === 0 || x - xTicks[xTicks.length - 1] >= 20) xTicks.push(x);
  }
  if (xTicks[xTicks.length - 1] !== xMax) xTicks.push(xMax);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-auto"
      role="img"
      aria-label={ariaLabel}
    >
      {/* Y-Achsen-Linien */}
      {yTicks.map((v, i) => (
        <g key={i}>
          <line
            x1={padL}
            x2={w - padR}
            y1={toY(v)}
            y2={toY(v)}
            stroke="#374151"
            strokeWidth={1}
            strokeDasharray={i === 1 ? '2 3' : ''}
          />
          <text
            x={padL - 4}
            y={toY(v) + 3}
            textAnchor="end"
            fontSize={9}
            fill="#9ca3af"
          >
            {v.toFixed(1)}
          </text>
        </g>
      ))}

      {/* Highlight-Bereich (z.B. Zukunft ab 2020) */}
      {highlightFrom !== undefined && highlightFrom > xMin && (
        <rect
          x={toX(highlightFrom)}
          y={padT}
          width={Math.max(0, w - padR - toX(highlightFrom))}
          height={h - padT - padB}
          fill="#f87171"
          opacity={0.06}
        />
      )}

      {/* X-Achsen-Beschriftung */}
      {xTicks.map((x, i) => (
        <text
          key={i}
          x={toX(x)}
          y={h - 6}
          textAnchor="middle"
          fontSize={9}
          fill="#9ca3af"
        >
          {x}
        </text>
      ))}

      {/* Linie */}
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />

      {/* Punkte */}
      {valid.map((p, i) => (
        <circle key={i} cx={toX(p.x)} cy={toY(p.y)} r={2.5} fill={color} />
      ))}

      <text x={w - padR} y={padT + 8} textAnchor="end" fontSize={9} fill="#6b7280">
        {unit}
      </text>
    </svg>
  );
}
