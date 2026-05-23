import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  GripVertical,
  Home,
  Locate,
  MapPin,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import AppHeader from './AppHeader';
import { loadIdentity } from '@/app/auth/identity';
import {
  type WeatherLocation,
  type WeatherSnapshot,
  type GeocodingHit,
  type AirQualitySnapshot,
  type MarineSnapshot,
  type ClimateSnapshot,
  type ClimateScenario,
  type WeatherValueId,
  type WeatherViewItem,
  loadWeatherView,
  saveWeatherView,
  resetWeatherView,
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

  // Aufgabe 1321 — welche Werte der Nutzer sehen will und in welcher Reihenfolge.
  const aregolandId = useMemo(() => loadIdentity()?.aregolandId ?? null, []);
  const [view, setView] = useState<WeatherViewItem[]>(() => loadWeatherView(aregolandId));
  const [viewSheetOpen, setViewSheetOpen] = useState(false);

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
    const refreshView = () => setView(loadWeatherView(aregolandId));
    window.addEventListener('aregoland-weather-locations-changed', refresh);
    window.addEventListener('aregoland-weather-active-changed', refresh);
    window.addEventListener('aregoland-weather-view-changed', refreshView);
    window.addEventListener('storage', refresh);
    window.addEventListener('storage', refreshView);
    return () => {
      window.removeEventListener('aregoland-weather-locations-changed', refresh);
      window.removeEventListener('aregoland-weather-active-changed', refresh);
      window.removeEventListener('aregoland-weather-view-changed', refreshView);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('storage', refreshView);
    };
  }, [aregolandId]);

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
              <DropdownMenu.Separator className="h-px bg-gray-700 my-1" />
              <DropdownMenu.Item
                onClick={() => setViewSheetOpen(true)}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <SlidersHorizontal size={18} />
                <span className="font-medium">{t('weather.customizeView')}</span>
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

        {active && (() => {
          // Aufgabe 1321: jede Karte wird über `renderValue(id)` gebaut. Die
          // Reihenfolge und Sichtbarkeit kommen aus der View-Konfiguration.
          const renderValue = (id: WeatherValueId): ReactNode => {
            switch (id) {
              case 'current':
                return renderCurrent({ active, snapshot, loading, t });
              case 'uv':
                return snapshot ? renderUv({ snapshot, t }) : null;
              case 'sun':
                return snapshot ? renderSun({ snapshot, t }) : null;
              case 'moon':
                return renderMoon({ t });
              case 'cloud_cover':
                return snapshot ? renderCloudCover({ snapshot, t }) : null;
              case 'apparent_temperature':
                return snapshot
                  ? renderSimple({
                      icon: '🌡️',
                      label: t('weather.apparentTemperature'),
                      value: t('weather.apparentTemperatureValue', {
                        c: Math.round(snapshot.current.apparentTemperature),
                      }),
                    })
                  : null;
              case 'pressure':
                return snapshot
                  ? renderSimple({
                      icon: '🌬️',
                      label: t('weather.pressure'),
                      value: t('weather.pressureValue', {
                        hpa: Math.round(snapshot.current.surfacePressure),
                      }),
                    })
                  : null;
              case 'visibility': {
                if (!snapshot) return null;
                const visibilityKm = snapshot.current.visibility / 1000;
                return renderSimple({
                  icon: '👁️',
                  label: t('weather.visibility'),
                  value:
                    visibilityKm >= 1
                      ? t('weather.visibilityValueKm', {
                          km: visibilityKm.toFixed(visibilityKm >= 10 ? 0 : 1),
                        })
                      : t('weather.visibilityValueM', {
                          m: Math.round(snapshot.current.visibility),
                        }),
                });
              }
              case 'wind_direction': {
                if (!snapshot) return null;
                const compass = compassDirection(snapshot.current.windDirection);
                return renderSimple({
                  icon: '🧭',
                  label: t('weather.windDirection'),
                  value: t('weather.windDirectionValue', {
                    deg: Math.round(snapshot.current.windDirection),
                    compass: t(`weather.compassShort.${compass}`),
                  }),
                });
              }
              case 'wind_gusts':
                return snapshot
                  ? renderSimple({
                      icon: '💨',
                      label: t('weather.windGusts'),
                      value: t('weather.windGustsValue', {
                        kmh: Math.round(snapshot.current.windGusts),
                      }),
                    })
                  : null;
              case 'dew_point':
                return snapshot
                  ? renderSimple({
                      icon: '💧',
                      label: t('weather.dewPoint'),
                      value: t('weather.dewPointValue', {
                        c: Math.round(snapshot.current.dewPoint),
                      }),
                    })
                  : null;
              case 'sunshine_duration': {
                if (!snapshot) return null;
                const seconds = snapshot.daily.sunshineDuration[0] ?? 0;
                const total = Math.round(seconds / 60);
                const hours = Math.floor(total / 60);
                const minutes = total % 60;
                return renderSimple({
                  icon: '☀️',
                  label: t('weather.sunshineToday'),
                  value:
                    hours > 0
                      ? t('weather.sunshineDurationHours', { h: hours, min: minutes })
                      : t('weather.sunshineDurationMinutes', { min: total }),
                });
              }
              case 'cloud_layers':
                return snapshot ? renderCloudLayers({ snapshot, t }) : null;
              case 'air_quality':
                return airSnapshot
                  ? renderAirQuality({
                      airSnapshot,
                      airDetailOpen,
                      setAirDetailOpen,
                      t,
                    })
                  : null;
              case 'pollen':
                return airSnapshot ? renderPollen({ airSnapshot, t }) : null;
              case 'marine':
                return hasMarineData(marineSnapshot) && marineSnapshot
                  ? renderMarine({
                      marineSnapshot,
                      marineDetailOpen,
                      setMarineDetailOpen,
                      t,
                    })
                  : null;
              case 'hourly':
                return snapshot && snapshot.hourly.time.length > 0
                  ? renderHourly({ snapshot, t })
                  : null;
              case 'weekly':
                return snapshot && snapshot.daily.time.length > 0
                  ? renderWeekly({ snapshot, t })
                  : null;
              case 'climate':
                return renderClimate({
                  climateSnapshot,
                  climateOpen,
                  setClimateOpen,
                  climateLoading,
                  climateError,
                  climateScenario,
                  setClimateScenario,
                  t,
                });
              default:
                return null;
            }
          };

          return (
          <div className="max-w-md mx-auto">
            {error && (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                {error}
              </div>
            )}

            {view
              .filter((v) => v.visible)
              .map(({ id }) => {
                const node = renderValue(id);
                if (node === null) return null;
                return <div key={id}>{node}</div>;
              })}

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
          );
        })()}
      </div>

      {/* Ansicht-anpassen-Sheet (Aufgabe 1321) */}
      {viewSheetOpen && (
        <ViewConfigSheet
          view={view}
          onChange={(next) => {
            setView(next);
            saveWeatherView(aregolandId, next);
          }}
          onReset={() => setView(resetWeatherView(aregolandId))}
          onClose={() => setViewSheetOpen(false)}
        />
      )}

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

// ── Wert-Renderer (Aufgabe 1321) ───────────────────────────────────────────
// Jeder Wetter-Wert ist eine eigene Karte. Der Wetter-Screen iteriert über die
// Nutzer-konfigurierte Reihenfolge und ruft pro Eintrag die passende Render-
// Funktion. Liefert die Funktion null, fällt die Karte aus (z.B. wenn Daten
// noch nicht da sind oder ein Wert für den Standort nicht relevant ist).

type T = ReturnType<typeof useTranslation>['t'];

interface SimpleCellProps {
  icon: string;
  label: string;
  value: string;
}

function renderSimple({ icon, label, value }: SimpleCellProps): ReactNode {
  return (
    <section
      aria-label={label}
      className="flex items-center gap-3 rounded-2xl bg-gray-800/60 border border-gray-700 px-4 py-3 mb-3 min-h-[56px]"
    >
      <span className="text-2xl shrink-0" aria-hidden="true">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-gray-400 leading-tight uppercase tracking-wide truncate">
          {label}
        </p>
        <p className="text-base font-semibold text-white leading-tight truncate">{value}</p>
      </div>
    </section>
  );
}

function renderCurrent({
  active,
  snapshot,
  loading,
  t,
}: {
  active: WeatherLocation;
  snapshot: WeatherSnapshot | null;
  loading: boolean;
  t: T;
}): ReactNode {
  return (
    <section
      aria-label={t('weather.currentLabel', { name: active.name })}
      className="rounded-2xl bg-gradient-to-br from-blue-700/40 to-gray-800 border border-gray-700 p-6 mb-3"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white truncate">{active.name}</h2>
          {active.shortLabel && (
            <p className="text-xs text-gray-400 truncate">{active.shortLabel}</p>
          )}
        </div>
        <div className="text-5xl shrink-0" aria-hidden="true">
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
  );
}

function renderUv({ snapshot, t }: { snapshot: WeatherSnapshot; t: T }): ReactNode {
  const uvCurrent = snapshot.current.uvIndex;
  const uvToday = snapshot.daily.uvIndexMax[0];
  const uvShown = uvCurrent > 0 ? uvCurrent : (uvToday ?? 0);
  const level = uvIndexLevel(uvShown);
  const barPct = Math.min(100, Math.round((uvShown / 11) * 100));
  const barColor =
    level === 'low'
      ? 'bg-green-500'
      : level === 'moderate'
        ? 'bg-yellow-400'
        : level === 'high'
          ? 'bg-orange-500'
          : level === 'veryHigh'
            ? 'bg-red-500'
            : 'bg-purple-500';
  return (
    <section
      aria-label={t('weather.uvIndex')}
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold text-gray-300 uppercase tracking-wide">
          {t('weather.uvIndex')}
        </span>
        <span className="text-sm text-gray-200">
          <span className="font-bold text-white">{uvShown.toFixed(1)}</span>{' '}
          <span className="text-gray-300">· {t(`weather.uvLevel.${level}`)}</span>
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
        <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
      </div>
    </section>
  );
}

function renderSun({ snapshot, t }: { snapshot: WeatherSnapshot; t: T }): ReactNode {
  const sunrise = snapshot.daily.sunrise[0];
  const sunset = snapshot.daily.sunset[0];
  return (
    <section
      aria-label={`${t('weather.sunrise')} / ${t('weather.sunset')}`}
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3 grid grid-cols-2 gap-4"
    >
      <div className="flex items-center gap-2">
        <span className="text-2xl" aria-hidden="true">🌅</span>
        <div className="min-w-0">
          <p className="text-[11px] text-gray-400 leading-tight">{t('weather.sunrise')}</p>
          <p className="text-sm font-semibold text-white leading-tight">{formatClock(sunrise)}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-2xl" aria-hidden="true">🌇</span>
        <div className="min-w-0">
          <p className="text-[11px] text-gray-400 leading-tight">{t('weather.sunset')}</p>
          <p className="text-sm font-semibold text-white leading-tight">{formatClock(sunset)}</p>
        </div>
      </div>
    </section>
  );
}

function renderMoon({ t }: { t: T }): ReactNode {
  const moon = moonPhaseForDate(new Date());
  return renderSimple({
    icon: moonPhaseEmoji(moon.phase),
    label: t('weather.moonPhase'),
    value: t(`weather.moon.${moon.phase}`),
  });
}

function renderCloudCover({
  snapshot,
  t,
}: {
  snapshot: WeatherSnapshot;
  t: T;
}): ReactNode {
  return renderSimple({
    icon: '☁️',
    label: t('weather.cloudCover'),
    value: t('weather.cloudLayerValue', {
      percent: Math.round(snapshot.current.cloudCover),
    }),
  });
}

function renderCloudLayers({
  snapshot,
  t,
}: {
  snapshot: WeatherSnapshot;
  t: T;
}): ReactNode {
  const c = snapshot.current;
  return (
    <section
      aria-label={t('weather.cloudLayersTitle')}
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-3">
        {t('weather.cloudLayersTitle')}
      </h3>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div className="flex flex-col items-center gap-1 rounded-xl bg-gray-900/50 border border-gray-700/60 px-2 py-3">
          <span className="text-2xl" aria-hidden="true">🌥️</span>
          <dt className="text-[10px] text-gray-400 uppercase tracking-wide">
            {t('weather.cloudLayerLow')}
          </dt>
          <dd className="text-sm font-semibold text-white tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverLow) })}
          </dd>
        </div>
        <div className="flex flex-col items-center gap-1 rounded-xl bg-gray-900/50 border border-gray-700/60 px-2 py-3">
          <span className="text-2xl" aria-hidden="true">⛅</span>
          <dt className="text-[10px] text-gray-400 uppercase tracking-wide">
            {t('weather.cloudLayerMid')}
          </dt>
          <dd className="text-sm font-semibold text-white tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverMid) })}
          </dd>
        </div>
        <div className="flex flex-col items-center gap-1 rounded-xl bg-gray-900/50 border border-gray-700/60 px-2 py-3">
          <span className="text-2xl" aria-hidden="true">☁️</span>
          <dt className="text-[10px] text-gray-400 uppercase tracking-wide">
            {t('weather.cloudLayerHigh')}
          </dt>
          <dd className="text-sm font-semibold text-white tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverHigh) })}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function renderAirQuality({
  airSnapshot,
  airDetailOpen,
  setAirDetailOpen,
  t,
}: {
  airSnapshot: AirQualitySnapshot;
  airDetailOpen: boolean;
  setAirDetailOpen: (fn: (v: boolean) => boolean) => void;
  t: T;
}): ReactNode {
  const aqi = airSnapshot.current.europeanAqi;
  const level = aqiLevel(aqi);
  const barPct = Math.min(100, Math.round((aqi / 100) * 100));
  const barColor =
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
  return (
    <section
      aria-label={t('weather.airQuality')}
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-2">
        {t('weather.airQuality')}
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
        <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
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
    </section>
  );
}

function renderPollen({
  airSnapshot,
  t,
}: {
  airSnapshot: AirQualitySnapshot;
  t: T;
}): ReactNode {
  const pollen = activePollen(airSnapshot);
  if (pollen.length === 0) return null;
  return (
    <section
      aria-label={t('weather.pollenTitle')}
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-2">
        {t('weather.pollenTitle')}
      </h3>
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
              <span
                className={`inline-block h-2 w-2 rounded-full ${lvlColor}`}
                aria-hidden="true"
              />
              <span className="text-gray-300 flex-1">{t(`weather.pollenLevel.${lvl}`)}</span>
              <span className="text-gray-400 tabular-nums shrink-0">
                {Math.round(ref)} <span className="text-gray-500">g/m³</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function renderMarine({
  marineSnapshot,
  marineDetailOpen,
  setMarineDetailOpen,
  t,
}: {
  marineSnapshot: MarineSnapshot;
  marineDetailOpen: boolean;
  setMarineDetailOpen: (fn: (v: boolean) => boolean) => void;
  t: T;
}): ReactNode {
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
      className="rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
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
              <li key={tide.time + tide.kind} className="flex items-center gap-3 text-xs">
                <span aria-hidden="true">{tide.kind === 'high' ? '🔼' : '🔽'}</span>
                <span className="text-gray-200 w-28 shrink-0">{t(`weather.tide.${tide.kind}`)}</span>
                <span className="text-gray-300 tabular-nums flex-1">{formatTideTime(tide.time)}</span>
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
                  <span className="col-span-2 text-gray-400 mt-1">{t('weather.windWaves')}</span>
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
                  <span className="col-span-2 text-gray-400 mt-2">{t('weather.swellWaves')}</span>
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
}

function renderHourly({
  snapshot,
  t,
}: {
  snapshot: WeatherSnapshot;
  t: T;
}): ReactNode {
  const now = Date.now();
  const items: { idx: number; iso: string }[] = [];
  for (let i = 0; i < snapshot.hourly.time.length; i++) {
    const iso = snapshot.hourly.time[i];
    const tMs = new Date(iso).getTime();
    if (tMs < now - 60 * 60 * 1000) continue;
    items.push({ idx: i, iso });
    if (items.length >= 24) break;
  }
  return (
    <section aria-label={t('weather.hourly')} className="mb-3">
      <h3 className="text-sm font-semibold text-gray-300 mb-2 px-1">{t('weather.hourly')}</h3>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {items.map(({ idx, iso }) => {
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
        })}
      </div>
    </section>
  );
}

function renderWeekly({
  snapshot,
  t,
}: {
  snapshot: WeatherSnapshot;
  t: T;
}): ReactNode {
  return (
    <section aria-label={t('weather.weekly')} className="mb-3">
      <h3 className="text-sm font-semibold text-gray-300 mb-2 px-1">{t('weather.weekly')}</h3>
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
  );
}

function renderClimate({
  climateSnapshot,
  climateOpen,
  setClimateOpen,
  climateLoading,
  climateError,
  climateScenario,
  setClimateScenario,
  t,
}: {
  climateSnapshot: ClimateSnapshot | null;
  climateOpen: boolean;
  setClimateOpen: (fn: (v: boolean) => boolean) => void;
  climateLoading: boolean;
  climateError: string | null;
  climateScenario: ClimateScenario;
  setClimateScenario: (s: ClimateScenario) => void;
  t: T;
}): ReactNode {
  return (
    <section
      aria-label={t('weather.climateSection')}
      className="mt-3 rounded-2xl bg-gray-800/60 border border-gray-700 p-4 mb-3"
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
  );
}

// ── Ansicht-anpassen-Sheet (Aufgabe 1321) ─────────────────────────────────
// Bottom-Sheet auf Mobile / zentriertes Modal auf Desktop. Nutzer aktiviert
// pro Wert einen Schalter und sortiert die Reihenfolge per Drag-Handle (dnd-kit
// Pointer/Touch-Sensoren, identisch zum Pattern in SpacesScreen).

interface ViewConfigSheetProps {
  view: WeatherViewItem[];
  onChange: (next: WeatherViewItem[]) => void;
  onReset: () => void;
  onClose: () => void;
}

function ViewConfigSheet({ view, onChange, onReset, onClose }: ViewConfigSheetProps) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = view.findIndex((v) => v.id === active.id);
    const newIndex = view.findIndex((v) => v.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onChange(arrayMove(view, oldIndex, newIndex));
  };

  const toggle = (id: WeatherValueId) => {
    onChange(view.map((v) => (v.id === id ? { ...v, visible: !v.visible } : v)));
  };

  return (
    <div
      className="fixed inset-0 bg-black/70 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="weather-view-sheet-title"
      onClick={onClose}
    >
      <div
        className="bg-gray-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border-t sm:border border-gray-700 max-w-md w-full max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
          <h2 id="weather-view-sheet-title" className="text-base font-bold text-white">
            {t('weather.viewSheetTitle')}
          </h2>
          <button
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-2 -mr-2 rounded-full text-gray-400 hover:text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <p className="px-4 py-2 text-xs text-gray-400 leading-relaxed">
          {t('weather.viewSheetHint')}
        </p>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={view.map((v) => v.id)} strategy={verticalListSortingStrategy}>
            <ul className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
              {view.map((item) => (
                <ViewConfigRow key={item.id} item={item} onToggle={() => toggle(item.id)} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
        <div className="border-t border-gray-800 p-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onReset}
            className="px-3 py-2 text-xs text-gray-300 hover:text-white rounded-lg hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
          >
            {t('weather.viewSheetReset')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-medium focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
          >
            {t('weather.viewSheetDone')}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ViewConfigRowProps {
  item: WeatherViewItem;
  onToggle: () => void;
}

function ViewConfigRow({ item, onToggle }: ViewConfigRowProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };
  const label = t(`weather.valueLabel.${item.id}`);
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2 px-2 py-2 rounded-xl ${
        isDragging ? 'bg-gray-700' : 'bg-gray-800/50'
      } border border-gray-700/60 min-h-[56px]`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t('weather.viewSheetDragHandle')}
        className="p-2 -ml-2 text-gray-400 hover:text-gray-200 cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <span className="flex-1 text-sm font-medium text-gray-100 truncate">{label}</span>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={item.visible}
        aria-label={t(item.visible ? 'weather.viewSheetHideValue' : 'weather.viewSheetShowValue', {
          name: label,
        })}
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-blue-500 ${
          item.visible ? 'bg-green-600' : 'bg-gray-600'
        }`}
      >
        <div
          className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${
            item.visible ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </li>
  );
}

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
