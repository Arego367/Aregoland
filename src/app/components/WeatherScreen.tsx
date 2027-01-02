import { appLocale, formatDecimal } from "@/app/lib/clock-format";
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from "@/i18n/react";
import {
  Home,
  Locate,
  MapPin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import AppHeader, { FLUSH_EDGE } from './AppHeader';
import AppMenu, { type AppMenuAction } from './AppMenu';
import Button from './Button';
import ChoicePills from './ChoicePills';
import CollapsibleSection from './CollapsibleSection';
import InlineError from "./InlineError";
import LiveRegion from './LiveRegion';
import ProgressBar from './ProgressBar';
import TextField from './TextField';
import { CenteredDialog, DialogTitle } from '@/app/components/ui/AppDialog';
import { loadIdentity } from '@/app/auth/identity';

/* ── Index-Skalen (Inhalt, keine Oberfläche) ──────────────────────────────────
 * Beides sind FREMDE Normen: der EU-Luftqualitätsindex und der UV-Index der WHO
 * geben Stufen UND Farben vor. Wir stellen sie dar, wir gestalten sie nicht —
 * dieselbe Einordnung wie die Wetterdaten selbst. Darum bewusst NICHT auf die
 * Theme-Rollen: die vier Funktions-Rollen können fünf bzw. sechs Stufen nicht
 * unterscheiden (zwei Messwerte sähen gleich aus — Informationsverlust). Die
 * Abstufung IST die Information.
 *
 * Hier gebündelt statt verstreut im JSX, damit die Zählung „keine harten Farben"
 * eindeutig bleibt: was in diesen Listen steht, ist Inhalt und zählt nicht mit.
 *
 * Auf den Balken sitzt kein Text (die Norm gilt also nicht auf der Fläche), und
 * die Stufe steht daneben als Wort — Farbe ist nie das einzige Merkmal.
 * rollen-umbau: nicht anfassen
 */
const UV_SCALE: Record<ReturnType<typeof uvIndexLevel>, string> = {
  low: 'bg-green-500', moderate: 'bg-yellow-400', high: 'bg-orange-500',
  veryHigh: 'bg-red-500', extreme: 'bg-purple-500',
};
const AQI_SCALE: Record<ReturnType<typeof aqiLevel>, string> = {
  good: 'bg-green-500', fair: 'bg-lime-500', moderate: 'bg-yellow-400',
  poor: 'bg-orange-500', veryPoor: 'bg-red-500', extremelyPoor: 'bg-purple-500',
};

import {
  type WeatherLocation,
  type WeatherSnapshot,
  type GeocodingHit,
  type AirQualitySnapshot,
  type MarineSnapshot,
  type ClimateSnapshot,
  type ClimateScenario,
  type WeatherValueId,
  loadWeatherView,
  loadLocations,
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
  CLIMATE_PAST_BASELINE,
  hasMarineData,
  compassDirection,
  geocode,
  getCurrentPosition,
  nameGpsLocation,
  nameMissingGpsLocation,
  locationErrorKey,
  startPolling,
  syncWeatherWidgetOnce,
  weatherCodeLabelKey,
  weatherCodeEmoji,
  upcomingHours,
  isSnapshotStale,
  placeToday,
  isRateLimited,
  locationDisplayName,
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
    return d.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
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
    const time = d.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return time;
    const day = d.toLocaleDateString(appLocale(), { weekday: 'short' });
    return `${day} ${time}`;
  } catch {
    return iso;
  }
}

function formatClock(iso: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

/**
 * Weekday of a calendar date `YYYY-MM-DD`. Read as that date in UTC and
 * formatted in UTC — `new Date('YYYY-MM-DD')` is UTC midnight, which device
 * time west of UTC shows as the day before.
 */
function formatWeekday(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString(appLocale(), { weekday: 'short', timeZone: 'UTC' });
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
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchKind, setSearchKind] = useState<'home' | 'manual'>('manual');
  const searchAbortRef = useRef<AbortController | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const gpsBusyRef = useRef(false);

  // Aufgabe 1321 / 1326 — welche Werte der Nutzer sehen will und in welcher
  // Reihenfolge. Wird seit 1326 ausschließlich im Startbildschirm-Settings
  // gepflegt; hier nur gelesen.
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? null, []);
  const [view, setView] = useState(() => loadWeatherView(deviceId));

  const active = useMemo(
    () => locations.find((l) => l.id === activeId) ?? locations[0] ?? null,
    [locations, activeId],
  );
  // The fetch effects follow the PLACE, not the object: any locations/active
  // event recreates `active`, and refetching for the same place doubled every
  // request.
  const activeKey = active ? `${active.id}|${active.latitude}|${active.longitude}` : '';
  const activeRef = useRef(active);
  activeRef.current = active;

  // A widget placed after the last push shows „Standort wählen" and opens this
  // screen — hand it the active location now.
  useEffect(() => {
    syncWeatherWidgetOnce();
  }, []);

  // 3526: a GPS entry still without its town gets one more lookup.
  useEffect(() => {
    nameMissingGpsLocation(appLocale());
  }, []);

  // Lokalen State mit Storage-Events synchron halten.
  useEffect(() => {
    const refresh = () => {
      setLocations(loadLocations());
      setActiveIdState(getActiveLocationId());
    };
    const refreshView = () => setView(loadWeatherView(deviceId));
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
  }, [deviceId]);

  // Snapshot für aktiven Standort laden — aus Cache und frisch. Switching the
  // place aborts the old fetches: a slower answer for A must not land in B's
  // tab, and A's end must not clear B's spinner.
  useEffect(() => {
    const loc = activeRef.current;
    if (!loc) {
      setSnapshot(null);
      setAirSnapshot(null);
      setMarineSnapshot(null);
      setClimateSnapshot(null);
      setClimateError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    const live = () => !ctrl.signal.aborted;
    setSnapshot(loadCachedSnapshot(loc.id));
    setAirSnapshot(loadCachedAirQuality(loc.id));
    setMarineSnapshot(loadCachedMarine(loc.id));
    setClimateSnapshot(loadCachedClimate(loc.id));
    setClimateError(null);
    setError(null);
    setLoading(true);
    refreshLocation(loc, ctrl.signal)
      .then((snap) => { if (live()) setSnapshot(snap); })
      // Der rohe Fehlertext des Netz-Stacks („Failed to fetch", „NetworkError
      // when attempting to fetch resource") stand hier bisher unübersetzt in der
      // roten Box. Ein englischer Technik-Satz sagt dem Nutzer nichts darüber,
      // was gerade nicht geht und was er tun kann (P14, A15) — also ein eigener
      // Satz. Die Ursache bleibt im Log; nur der Bildschirm spricht Deutsch.
      .catch((err) => {
        if (!live()) return;
        console.warn('[weather] forecast refresh failed', err);
        setError(t('weather.loadFailed'));
      })
      .finally(() => { if (live()) setLoading(false); });
    refreshAirQuality(loc, ctrl.signal)
      .then((snap) => { if (live()) setAirSnapshot(snap); })
      .catch((err) => { if (live()) console.warn('[weather] air-quality load failed', err); });
    refreshMarine(loc, ctrl.signal)
      .then((snap) => { if (live()) setMarineSnapshot(snap); })
      .catch((err) => { if (live()) console.warn('[weather] marine load failed', err); });
    // The fetches above are this place's first tick — the poller only keeps it
    // fresh from here on, and stops when the screen shows another place.
    const releasePolling = startPolling(loc.id, { immediate: false });
    const onSnapshotChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === loc.id) {
        const fresh = loadCachedSnapshot(loc.id);
        if (fresh) setSnapshot(fresh);
      }
    };
    const onAirChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === loc.id) {
        const fresh = loadCachedAirQuality(loc.id);
        if (fresh) setAirSnapshot(fresh);
      }
    };
    const onMarineChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === loc.id) {
        const fresh = loadCachedMarine(loc.id);
        if (fresh) setMarineSnapshot(fresh);
      }
    };
    const onClimateChange = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      if (ev.detail?.locationId === loc.id) {
        const fresh = loadCachedClimate(loc.id);
        if (fresh) setClimateSnapshot(fresh);
      }
    };
    window.addEventListener('aregoland-weather-snapshot-changed', onSnapshotChange);
    window.addEventListener('aregoland-air-snapshot-changed', onAirChange);
    window.addEventListener('aregoland-marine-snapshot-changed', onMarineChange);
    window.addEventListener('aregoland-climate-snapshot-changed', onClimateChange);
    return () => {
      ctrl.abort();
      releasePolling();
      window.removeEventListener('aregoland-weather-snapshot-changed', onSnapshotChange);
      window.removeEventListener('aregoland-air-snapshot-changed', onAirChange);
      window.removeEventListener('aregoland-marine-snapshot-changed', onMarineChange);
      window.removeEventListener('aregoland-climate-snapshot-changed', onClimateChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // Klima-Daten holen wenn die Sektion geöffnet ist und der Cache des
  // angezeigten Orts leer/abgelaufen ist. Antwort ist groß (~5–8 MB), daher
  // kein Polling, keine Hintergrund-Vorab-Anfrage — nur bei offener Sektion.
  // Keyed on the place: switching A → B with the section open fetches B and
  // aborts A (A's late answer must not show under B).
  useEffect(() => {
    const loc = activeRef.current;
    if (!loc || !climateOpen) {
      setClimateLoading(false);
      return;
    }
    if (isClimateFresh(loadCachedClimate(loc.id))) {
      setClimateLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setClimateLoading(true);
    setClimateError(null);
    refreshClimate(loc, ctrl.signal)
      .then((snap) => { if (!ctrl.signal.aborted) setClimateSnapshot(snap); })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        // The cause goes to the log; the screen names only what the user can
        // act on (rate limit = later), never the raw „Climate HTTP 500".
        console.warn('[weather] climate load failed', err);
        setClimateError(t(isRateLimited(err) ? 'weather.climateRateLimited' : 'weather.climateError'));
      })
      .finally(() => { if (!ctrl.signal.aborted) setClimateLoading(false); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, climateOpen]);

  // Such-Eingabe mit Debounce.
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim()) {
      // An emptied field also ends a search still in flight — its hits would
      // otherwise land under the empty field.
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      setSearching(false);
      setSearchResults([]);
      setSearchError(null);
      return;
    }
    const handle = window.setTimeout(async () => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearching(true);
      setSearchError(null);
      try {
        const results = await geocode(searchQuery.trim(), ctrl.signal, appLocale());
        if (!ctrl.signal.aborted) setSearchResults(results);
      } catch (err) {
        if (!ctrl.signal.aborted) {
          // Vorher blieb die Liste hier still leer — und die Anzeige sagte
          // „Keine Treffer". Das ist nicht bloss karg, es ist falsch: der Ort
          // existiert, nur die Anfrage kam nicht durch. Ein „geht nicht" ohne
          // Grund ist keine Antwort (P14), ein FALSCHER Grund erst recht nicht.
          console.warn('[weather] geocode failed', err);
          setSearchResults([]);
          setSearchError(t('weather.searchFailed'));
        }
      } finally {
        // Only the newest search ends the spinner — an aborted older one would
        // flash „keine Treffer" while the new one is still running.
        if (searchAbortRef.current === ctrl) setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchOpen]);

  const openSearch = (kind: 'home' | 'manual') => {
    setSearchKind(kind);
    setSearchQuery('');
    setSearchResults([]);
    setSearchError(null);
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
    if (!entry) {
      // Not stored on this device — say so in the search window instead of
      // selecting an entry that is not there.
      setSearchError(t('weather.saveFailed'));
      return;
    }
    setActiveLocationId(entry.id);
    setSearchOpen(false);
  };

  const addLocationByGps = async () => {
    // One request at a time — a double tap started two native requests.
    if (gpsBusyRef.current) return;
    gpsBusyRef.current = true;
    setGpsBusy(true);
    setError(null);
    try {
      const pos = await getCurrentPosition();
      // Added nameless („Mein Standort"); the town follows from the phone's own
      // lookup (nameGpsLocation) once it answers.
      const entry = addLocation({
        kind: 'gps',
        name: '',
        shortLabel: undefined,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
      if (!entry) {
        setError(t('weather.saveFailed'));
        return;
      }
      setActiveLocationId(entry.id);
      void nameGpsLocation(entry, appLocale());
    } catch (err) {
      // P14: der Grund steht dort, wo es nicht ging — und sagt, wer ihn
      // auflösen kann (Berechtigung/Standort-Schalter = der Mensch, kein
      // Anbieter = wir).
      setError(t(locationErrorKey(err)));
      console.warn('[weather] gps failed', err);
    } finally {
      gpsBusyRef.current = false;
      setGpsBusy(false);
    }
  };

  // Die drei Wege zu einem Standort — EINE Liste, zwei Auslöser: das Kopf-Menü
  // (0.1.1: jede Seiten-Aktion läuft dorthin) und die Kachel am Ende der
  // Standort-Reiter. Zwei Auslöser sind hier kein Zweitbau, sondern die Antwort
  // auf Support #108: solange kein Standort da ist, stehen die drei großen
  // Knöpfe im Leer-Zustand — sobald einer existiert, verschwanden sie, und der
  // einzige verbliebene Weg lag hinter dem Konto-Avatar. Wer dort nicht sucht,
  // findet nichts. Die Kachel steht da, wo die Standorte stehen.
  const addActions: AppMenuAction[] = [
    { id: 'home', label: t('weather.chooseHome'), icon: Home, onClick: () => openSearch('home') },
    { id: 'city', label: t('weather.addByCity'), icon: MapPin, onClick: () => openSearch('manual') },
    { id: 'gps', label: t('weather.useGps'), icon: Locate, onClick: () => void addLocationByGps() },
  ];

  const handleRemove = (id: string) => {
    removeLocation(id);
    const remaining = loadLocations();
    setLocations(remaining);
    if (activeId === id) {
      setActiveIdState(remaining[0]?.id ?? null);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t('weather.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        actions={[
          {
            id: 'addLocation',
            label: t('weather.addLocation'),
            icon: Plus,
            submenu: addActions,
          },
          { id: 'search', label: t('weather.search'), icon: Search, onClick: () => openSearch('manual') },
        ]}
      />

      {/* Standort-Reiter */}
      {locations.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-3 border-b border-line shrink-0">
          <div className="flex gap-2 overflow-x-auto flex-1 min-w-0">
            {locations.map((loc) => {
              const isActive = active?.id === loc.id;
              const Icon = loc.kind === 'home' ? Home : loc.kind === 'gps' ? Locate : MapPin;
              return (
                <div
                  key={loc.id}
                  className={`flex items-center rounded-xl whitespace-nowrap ${
                    isActive
                      ? 'bg-accent text-accent-fg'
                      : 'bg-surface text-fg-muted'
                  }`}
                >
                  {/* EAA: zwei Geschwister-Knöpfe statt verschachteltem role="button"
                      — Auswahl-Knopf + Entfernen-Knopf, je 44px Tap-Ziel. */}
                  <button
                    onClick={() => {
                      setActiveLocationId(loc.id);
                      setActiveIdState(loc.id);
                    }}
                    aria-pressed={isActive}
                    className={`flex items-center gap-2 ps-3 pe-2 py-2 rounded-s-xl text-sm font-medium min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${isActive ? '' : 'hover:bg-surface-2'}`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span>{locationDisplayName(loc, t)}</span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemove(loc.id);
                    }}
                    aria-label={t('weather.removeLocation')}
                    className="opacity-60 hover:opacity-100 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-e-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
          {/* Der sichtbare Weg zu einem weiteren Standort — dort, wo die
              Standorte ohnehin stehen. Auslöser + Fläche + Einträge kommen aus
              dem Menü-Baustein (0.1.33); der Kopf bleibt unberührt (0.1.1
              erlaubt dort keinen eigenen Knopf).

              Bewusst NEBEN der Roll-Leiste statt darin: bei zwei, drei Orten
              scrollt die Leiste, und ein Weg, den man erst herschieben muss,
              ist auf einem Handy so gut wie keiner. */}
          <AppMenu
            align="end"
            label={t('weather.addLocation')}
            actions={addActions}
            trigger={
              <button
                className="shrink-0 flex items-center justify-center rounded-xl bg-surface text-fg-muted min-h-[44px] min-w-[44px] hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                <span className="sr-only">{t('weather.addLocation')}</span>
                <Plus size={20} aria-hidden="true" />
              </button>
            }
          />
        </div>
      )}

      {/* Detail-Anzeige */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        {!active && (
          <div className="max-w-md mx-auto text-center pt-12">
            <p className="text-6xl mb-4" aria-hidden="true">🌤️</p>
            <h2 className="text-xl font-bold text-fg mb-2">{t('weather.empty.title')}</h2>
            <p className="text-sm text-fg-muted mb-6 leading-relaxed">{t('weather.empty.body')}</p>
            {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
                Abruf bzw. der Ortung — sonst bliebe er beim Erscheinen stumm. */}
            <LiveRegion tone="assertive" className="mb-6">
              {error && (
                <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger text-start">
                  {error}
                </div>
              )}
            </LiveRegion>
            <div className="space-y-2">
              <Button onClick={() => openSearch('home')} block>
                <Home size={18} aria-hidden="true" />
                {t('weather.chooseHome')}
              </Button>
              <Button variant="secondary" onClick={() => openSearch('manual')} block className="text-fg">
                <MapPin size={18} aria-hidden="true" />
                {t('weather.addByCity')}
              </Button>
              <Button variant="secondary" onClick={() => void addLocationByGps()} disabled={gpsBusy} block className="text-fg">
                <Locate size={18} aria-hidden="true" />
                {t('weather.useGps')}
              </Button>
            </div>
            <p className="text-xs text-fg-muted mt-6 leading-relaxed">{t('weather.privacyNoteSync')}</p>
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
                          km: formatDecimal(visibilityKm, visibilityKm >= 10 ? 0 : 1),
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
            {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
                Abruf — sonst bliebe er beim Erscheinen stumm. */}
            <LiveRegion tone="assertive" className="mb-4">
              {error && (
                <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
                  {error}
                </div>
              )}
            </LiveRegion>

            {view
              .filter((v) => v.visible)
              .map(({ id }) => {
                const node = renderValue(id);
                if (node === null) return null;
                return <div key={id}>{node}</div>;
              })}

            <footer className="mt-6 pt-4 border-t border-line text-center">
              <p className="text-[11px] text-fg-muted leading-relaxed">
                <a
                  href="https://open-meteo.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-fg-muted underline underline-offset-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent rounded"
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

      {/* Such-Modal — zentrale CenteredDialog (Fokus-Falle, Esc, Overlay aus DS) */}
      <CenteredDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        size="md"
        padding="none"
        className="flex flex-col overflow-hidden [--sheet-max:80vh]"
      >
        <DialogTitle className="sr-only">{t('weather.searchTitle')}</DialogTitle>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
          {/* Suchfeld aus dem Baustein (0.1.37, Form `search`) — Lupe und
              Leeren-Kreuz gehören ihm, vorher stand hier ein rohes `input`. */}
          <TextField
            form="search"
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t('weather.searchPlaceholder')}
            ariaLabel={t('weather.searchPlaceholder')}
            autoFocus
            className="flex-1 min-w-0"
          />
          <button
            onClick={() => setSearchOpen(false)}
            aria-label={t('common.close')}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-fg-muted hover:text-fg hover:bg-fg/10 focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {/* Randbündig (0.1.50, Stufe 0) — Trefferzeile trägt ihren Rand selbst. */}
        <div className={`flex-1 overflow-y-auto ${FLUSH_EDGE}`}>
          {searching && (
            <p className="px-4 py-6 text-sm text-fg-muted">{t('weather.searching')}</p>
          )}
          {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach der
              Suche — sonst bliebe er beim Erscheinen stumm. */}
          <InlineError className="px-4 pb-4">{!searching && searchError ? searchError : null}</InlineError>
          {!searching && !searchError && searchQuery.trim() && searchResults.length === 0 && (
            <p className="px-4 py-6 text-sm text-fg-muted">{t('weather.noMatches')}</p>
          )}
          {searchResults.map((hit, idx) => {
            const sub = [hit.admin1, hit.country].filter(Boolean).join(', ');
            return (
              <button
                key={`${hit.latitude}-${hit.longitude}-${idx}`}
                onClick={() => pickHit(hit)}
                className="w-full flex items-center gap-3 px-4 py-3 min-h-[44px] hover:bg-surface text-start transition-colors focus-visible:ring-2 focus-visible:ring-accent"
              >
                <MapPin size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-fg truncate">{hit.name}</p>
                  {sub && <p className="text-xs text-fg-muted truncate">{sub}</p>}
                </div>
              </button>
            );
          })}
        </div>
        <p className="px-4 py-2 text-[10px] text-fg-muted border-t border-line">
          {t('weather.searchSourceNote')}
        </p>
      </CenteredDialog>
    </div>
  );
}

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
      className="flex items-center gap-3 rounded-2xl bg-surface border border-line px-4 py-3 mb-3 min-h-[56px]"
    >
      <span className="text-2xl shrink-0" aria-hidden="true">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-fg-muted leading-tight uppercase tracking-wide truncate">
          {label}
        </p>
        <p className="text-base font-semibold text-fg leading-tight truncate">{value}</p>
      </div>
    </section>
  );
}

export function renderCurrent({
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
  const name = locationDisplayName(active, t);
  // Days offline must not pass as „now": an old stand is dimmed and says when
  // it is from (with the date once it is not from today).
  const stale = snapshot ? isSnapshotStale(snapshot) : false;
  return (
    <section
      aria-label={t('weather.currentLabel', { name })}
      className="rounded-2xl bg-accent-soft border border-line p-6 mb-3"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-fg truncate">{name}</h2>
          {active.shortLabel && (
            <p className="text-xs text-fg-muted truncate">{active.shortLabel}</p>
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
          <p className={`text-5xl font-extrabold text-fg mt-3 ${stale ? 'opacity-60' : ''}`}>
            {Math.round(snapshot.current.temperature)}°
          </p>
          <p className="text-sm text-fg-muted mt-1">
            {t(weatherCodeLabelKey(snapshot.current.weatherCode))} ·{' '}
            {t('weather.wind', { speed: Math.round(snapshot.current.windSpeed) })} ·{' '}
            {t('weather.humidityValue', { percent: Math.round(snapshot.current.humidity) })}
          </p>
          {(() => {
            const rainToday = snapshot.daily.precipitationSum[0] ?? 0;
            const snowToday = snapshot.daily.snowfallSum[0] ?? 0;
            if (rainToday < 0.1 && snowToday < 0.1) return null;
            return (
              <p className="text-sm text-accent mt-1 flex items-center gap-3 flex-wrap">
                {rainToday >= 0.1 && (
                  <span aria-label={t('weather.rainTodayAria')}>
                    <span aria-hidden="true">💧</span>{' '}
                    {t('weather.rainTodayValue', { mm: formatDecimal(rainToday, 1) })}
                  </span>
                )}
                {snowToday >= 0.1 && (
                  <span aria-label={t('weather.snowTodayAria')}>
                    <span aria-hidden="true">❄️</span>{' '}
                    {t('weather.snowTodayValue', { cm: formatDecimal(snowToday, 1) })}
                  </span>
                )}
              </p>
            );
          })()}
          <p className={`mt-3 ${stale ? 'text-xs font-semibold text-fg' : 'text-[10px] text-fg-muted'}`}>
            {(() => {
              const at = new Date(snapshot.fetchedAt);
              const time = at.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
              if (at.toDateString() === new Date().toDateString()) {
                return t(stale ? 'weather.staleSince' : 'weather.lastUpdate', { time });
              }
              const date = at.toLocaleDateString(appLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
              return t(stale ? 'weather.staleSinceDate' : 'weather.lastUpdateDate', { date, time });
            })()}
          </p>
        </>
      ) : (
        <p className="text-sm text-fg-muted mt-4">
          {loading ? t('weather.loading') : t('weather.noData')}
        </p>
      )}
    </section>
  );
}

export function renderUv({ snapshot, t }: { snapshot: WeatherSnapshot; t: T }): ReactNode {
  // Immer den aktuellen Stunden-Wert zeigen — nicht das Tages-Maximum.
  // Nachts ist der aktuelle UV-Index 0, und das ist korrekt.
  const uvShown = snapshot.current.uvIndex;
  const level = uvIndexLevel(uvShown);
  return (
    <section
      aria-label={t('weather.uvIndex')}
      className="rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      {/* Fortschrittsbalken (0.1.41) mit dem Skalen-Ton: die Füllfarbe schreibt
          der WHO-UV-Index vor, alles übrige gehört dem Baustein — auch der
          Stand in Worten, der damit an der Sprachausgabe hängt. */}
      <ProgressBar
        title={t('weather.uvIndex')}
        label={`${formatDecimal(uvShown, 1)} · ${t(`weather.uvLevel.${level}`)}`}
        value={uvShown}
        max={11}
        tone="scale"
        scaleFill={UV_SCALE[level]}
      />
    </section>
  );
}

function renderSun({ snapshot, t }: { snapshot: WeatherSnapshot; t: T }): ReactNode {
  const sunrise = snapshot.daily.sunrise[0];
  const sunset = snapshot.daily.sunset[0];
  return (
    <section
      aria-label={`${t('weather.sunrise')} / ${t('weather.sunset')}`}
      className="rounded-2xl bg-surface border border-line p-4 mb-3 grid grid-cols-2 gap-4"
    >
      <div className="flex items-center gap-2">
        <span className="text-2xl" aria-hidden="true">🌅</span>
        <div className="min-w-0">
          <p className="text-[11px] text-fg-muted leading-tight">{t('weather.sunrise')}</p>
          <p className="text-sm font-semibold text-fg leading-tight">{formatClock(sunrise)}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-2xl" aria-hidden="true">🌇</span>
        <div className="min-w-0">
          <p className="text-[11px] text-fg-muted leading-tight">{t('weather.sunset')}</p>
          <p className="text-sm font-semibold text-fg leading-tight">{formatClock(sunset)}</p>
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
      className="rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-3">
        {t('weather.cloudLayersTitle')}
      </h3>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div className="flex flex-col items-center gap-1 rounded-xl bg-background border border-line px-2 py-3">
          <span className="text-2xl" aria-hidden="true">🌥️</span>
          <dt className="text-[10px] text-fg-muted uppercase tracking-wide">
            {t('weather.cloudLayerLow')}
          </dt>
          <dd className="text-sm font-semibold text-fg tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverLow) })}
          </dd>
        </div>
        <div className="flex flex-col items-center gap-1 rounded-xl bg-background border border-line px-2 py-3">
          <span className="text-2xl" aria-hidden="true">⛅</span>
          <dt className="text-[10px] text-fg-muted uppercase tracking-wide">
            {t('weather.cloudLayerMid')}
          </dt>
          <dd className="text-sm font-semibold text-fg tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverMid) })}
          </dd>
        </div>
        <div className="flex flex-col items-center gap-1 rounded-xl bg-background border border-line px-2 py-3">
          <span className="text-2xl" aria-hidden="true">☁️</span>
          <dt className="text-[10px] text-fg-muted uppercase tracking-wide">
            {t('weather.cloudLayerHigh')}
          </dt>
          <dd className="text-sm font-semibold text-fg tabular-nums">
            {t('weather.cloudLayerValue', { percent: Math.round(c.cloudCoverHigh) })}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function renderAirQuality({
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
  // No index sent = no bar: a missing value shown as 0 would read „gut".
  if (aqi === null) return null;
  const level = aqiLevel(aqi);
  const micro = (v: number | null) => (v === null ? '—' : `${formatDecimal(v, 1)} µg/m³`);
  return (
    <section
      aria-label={t('weather.airQuality')}
      className="rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      {/* Wie beim UV-Index: Skalen-Ton, Füllfarbe aus der EU-Luftgüte-Norm. Die
          frühere Überschrift ist weg — sie sagte dasselbe wie der Titel des
          Bausteins, stand also zweimal da. */}
      <ProgressBar
        title={t('weather.airQuality')}
        label={`${Math.round(aqi)} · ${t(`weather.aqiLevel.${level}`)}`}
        value={aqi}
        max={100}
        tone="scale"
        scaleFill={AQI_SCALE[level]}
      />
      {/* Aufklapper aus dem Baustein (0.1.36, Variante `inline`) — der Pfeil,
          seine Drehung, die Auf-/Zu-Geste und die Verbindung Kopf ↔ Inhalt
          gehören ihm. Vorher stand hier eine eigene Klapp-Mechanik. */}
      <CollapsibleSection
        variant="inline"
        className="mt-3"
        title={t('weather.airDetailTitle')}
        isOpen={airDetailOpen}
        onToggle={() => setAirDetailOpen((v) => !v)}
      >
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt className="text-fg-muted">{t('weather.pm25')}</dt>
          <dd className="text-fg text-end tabular-nums">{micro(airSnapshot.current.pm2_5)}</dd>
          <dt className="text-fg-muted">{t('weather.pm10')}</dt>
          <dd className="text-fg text-end tabular-nums">{micro(airSnapshot.current.pm10)}</dd>
          <dt className="text-fg-muted">{t('weather.no2')}</dt>
          <dd className="text-fg text-end tabular-nums">{micro(airSnapshot.current.nitrogenDioxide)}</dd>
          <dt className="text-fg-muted">{t('weather.o3')}</dt>
          <dd className="text-fg text-end tabular-nums">{micro(airSnapshot.current.ozone)}</dd>
        </dl>
      </CollapsibleSection>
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
      className="rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-2">
        {t('weather.pollenTitle')}
      </h3>
      <ul className="space-y-1.5">
        {pollen.map(({ kind, current }) => {
          // Aktueller Stunden-Wert, nicht das Tages-Maximum.
          const lvl = pollenLevel(current);
          const lvlColor =
            lvl === 'none'
              ? 'bg-surface-2'
              : lvl === 'low'
                ? 'bg-accent'
                : lvl === 'moderate'
                  ? 'bg-warning'
                  : lvl === 'high'
                    ? 'bg-warning'
                    : 'bg-danger';
          return (
            <li key={kind} className="flex items-center gap-3 text-xs">
              <span className="text-fg-muted w-20 shrink-0">
                {t(`weather.pollen.${kind}`)}
              </span>
              <span
                className={`inline-block h-2 w-2 rounded-full ${lvlColor}`}
                aria-hidden="true"
              />
              <span className="text-fg-muted flex-1">{t(`weather.pollenLevel.${lvl}`)}</span>
              <span className="text-fg-muted tabular-nums shrink-0">
                {t('weather.pollenValue', { value: Math.round(current) })}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function renderMarine({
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
      className="rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide mb-3 flex items-center gap-2">
        <span aria-hidden="true">🌊</span>
        {t('weather.waterSection')}
      </h3>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        {wave !== null && (
          <>
            <dt className="text-fg-muted">{t('weather.waveHeight')}</dt>
            <dd className="text-fg text-end tabular-nums">
              {formatDecimal(wave, 2)} m
              {dir !== null && (
                <span className="text-fg-muted ms-2">
                  {t(`weather.compass.${compassDirection(dir)}`)} ({Math.round(dir)}°)
                </span>
              )}
            </dd>
          </>
        )}
        {sst !== null && (
          <>
            <dt className="text-fg-muted">{t('weather.seaSurfaceTemperature')}</dt>
            <dd className="text-fg text-end tabular-nums">
              {t('weather.seaSurfaceTemperatureValue', { c: formatDecimal(sst, 1) })}
            </dd>
          </>
        )}
      </dl>
      {nextTides.length > 0 && (
        <div className="mt-4 pt-3 border-t border-line">
          <p className="text-xs text-fg-muted mb-2">{t('weather.tideTitle')}</p>
          <ul className="space-y-1.5">
            {nextTides.map((tide) => (
              <li key={tide.time + tide.kind} className="flex items-center gap-3 text-xs">
                <span aria-hidden="true">{tide.kind === 'high' ? '🔼' : '🔽'}</span>
                <span className="text-fg-muted w-28 shrink-0">{t(`weather.tide.${tide.kind}`)}</span>
                <span className="text-fg-muted tabular-nums flex-1">{formatTideTime(tide.time)}</span>
                <span className="text-fg-muted tabular-nums shrink-0">
                  {tide.height >= 0 ? '+' : ''}
                  {formatDecimal(tide.height, 2)} m
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {hasDetail && (
        <CollapsibleSection
          variant="inline"
          className="mt-3"
          title={t('weather.waterDetailTitle')}
          isOpen={marineDetailOpen}
          onToggle={() => setMarineDetailOpen((v) => !v)}
        >
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {hasWindWave && (
              <>
                <span className="col-span-2 text-fg-muted mt-1">{t('weather.windWaves')}</span>
                <span className="text-fg-muted ps-3">{t('weather.waveHeight')}</span>
                <span className="text-fg text-end tabular-nums">
                  {formatDecimal(m.windWaveHeight ?? 0, 2)} m
                </span>
                {m.windWaveDirection !== null && (
                  <>
                    <span className="text-fg-muted ps-3">{t('weather.waveDirection')}</span>
                    <span className="text-fg text-end tabular-nums">
                      {t(`weather.compass.${compassDirection(m.windWaveDirection)}`)}{' '}
                      ({Math.round(m.windWaveDirection)}°)
                    </span>
                  </>
                )}
                {m.windWavePeriod !== null && (
                  <>
                    <span className="text-fg-muted ps-3">{t('weather.wavePeriod')}</span>
                    <span className="text-fg text-end tabular-nums">
                      {formatDecimal(m.windWavePeriod, 1)} s
                    </span>
                  </>
                )}
              </>
            )}
            {hasSwell && (
              <>
                <span className="col-span-2 text-fg-muted mt-2">{t('weather.swellWaves')}</span>
                <span className="text-fg-muted ps-3">{t('weather.waveHeight')}</span>
                <span className="text-fg text-end tabular-nums">
                  {formatDecimal(m.swellWaveHeight ?? 0, 2)} m
                </span>
                {m.swellWaveDirection !== null && (
                  <>
                    <span className="text-fg-muted ps-3">{t('weather.waveDirection')}</span>
                    <span className="text-fg text-end tabular-nums">
                      {t(`weather.compass.${compassDirection(m.swellWaveDirection)}`)}{' '}
                      ({Math.round(m.swellWaveDirection)}°)
                    </span>
                  </>
                )}
                {m.swellWavePeriod !== null && (
                  <>
                    <span className="text-fg-muted ps-3">{t('weather.wavePeriod')}</span>
                    <span className="text-fg text-end tabular-nums">
                      {formatDecimal(m.swellWavePeriod, 1)} s
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        </CollapsibleSection>
      )}
    </section>
  );
}

export function renderHourly({
  snapshot,
  t,
}: {
  snapshot: WeatherSnapshot;
  t: T;
}): ReactNode {
  // The stamps are the place's local time without offset — `upcomingHours`
  // reads them through the place's UTC offset, so a device in another time
  // zone gets the right next 24 hours (`new Date(iso)` read device time).
  const items = upcomingHours(snapshot, 24).map((h) => ({ idx: h.index, iso: h.iso, isDay: h.isDay }));
  if (items.length === 0) return null;
  return (
    <section aria-label={t('weather.hourly')} className="mb-3">
      <h3 className="text-sm font-semibold text-fg-muted mb-2 px-1">{t('weather.hourly')}</h3>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {items.map(({ idx, iso, isDay }) => {
          const prob = snapshot.hourly.precipitationProbability[idx] ?? 0;
          const rainMm = snapshot.hourly.precipitation[idx] ?? 0;
          const snowCm = snapshot.hourly.snowfall[idx] ?? 0;
          return (
            <div
              key={iso}
              className="flex flex-col items-center gap-1 px-3 py-2 rounded-xl bg-surface min-w-[64px] shrink-0"
            >
              <span className="text-[11px] text-fg-muted">{formatHour(iso)}</span>
              <span className="text-xl" aria-hidden="true">
                {weatherCodeEmoji(snapshot.hourly.weatherCode[idx] ?? 0, isDay)}
              </span>
              <span className="text-sm font-semibold text-fg">
                {Math.round(snapshot.hourly.temperature[idx] ?? 0)}°
              </span>
              {prob >= 10 && (
                <span
                  className="text-[10px] text-accent flex items-center gap-0.5"
                  aria-label={t('weather.rainProbAria', { percent: prob })}
                >
                  <span aria-hidden="true">💧</span>
                  {prob}%
                </span>
              )}
              {rainMm >= 0.1 && (
                <span
                  className="text-[10px] text-accent tabular-nums"
                  aria-label={t('weather.rainAmountAria', { mm: formatDecimal(rainMm, 1) })}
                >
                  {formatDecimal(rainMm, 1)} mm
                </span>
              )}
              {snowCm >= 0.1 && (
                <span
                  className="text-[10px] text-icon-cyan tabular-nums flex items-center gap-0.5"
                  aria-label={t('weather.snowAmountAria', { cm: formatDecimal(snowCm, 1) })}
                >
                  <span aria-hidden="true">❄️</span>
                  {formatDecimal(snowCm, 1)} cm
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
  // „Heute" is today AT THE PLACE, not on the device.
  const today = placeToday(snapshot);
  return (
    <section aria-label={t('weather.weekly')} className="mb-3">
      <h3 className="text-sm font-semibold text-fg-muted mb-2 px-1">{t('weather.weekly')}</h3>
      <div className="rounded-2xl bg-surface border border-line divide-y divide-line">
        {snapshot.daily.time.map((iso, idx) => (
          <div key={iso} className="flex items-center gap-3 px-4 py-3">
            <span className="text-sm font-medium text-fg-muted w-16 shrink-0">
              {iso === today ? t('weather.today') : formatWeekday(iso)}
            </span>
            <span className="text-xl shrink-0" aria-hidden="true">
              {weatherCodeEmoji(snapshot.daily.weatherCode[idx] ?? 0)}
            </span>
            <span className="flex-1 text-xs text-fg-muted truncate">
              {t(weatherCodeLabelKey(snapshot.daily.weatherCode[idx] ?? 0))}
            </span>
            {(snapshot.daily.precipitationProbabilityMax[idx] ?? 0) >= 10 && (
              <span className="text-xs text-accent shrink-0">
                {snapshot.daily.precipitationProbabilityMax[idx]}%
              </span>
            )}
            <span className="text-sm font-semibold text-fg-muted shrink-0 w-12 text-end">
              {Math.round(snapshot.daily.temperatureMin[idx] ?? 0)}°
            </span>
            <span className="text-sm font-semibold text-fg shrink-0 w-12 text-end">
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
      className="mt-3 rounded-2xl bg-surface border border-line p-4 mb-3"
    >
      {/* Frei gebauter Titel (0.1.36): zweizeilig, darum ist `ariaLabel`
          Pflicht — nichts Bedienbares darin, er sitzt IM Aufklapp-Knopf. */}
      <CollapsibleSection
        variant="inline"
        title={
          <>
            <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wide flex items-center gap-2">
              <span aria-hidden="true">🌍</span>
              {t('weather.climateSection')}
            </h3>
            <p className="text-[11px] text-fg-muted mt-0.5">{t('weather.climateIntro')}</p>
          </>
        }
        ariaLabel={t('weather.climateSection')}
        isOpen={climateOpen}
        onToggle={() => setClimateOpen((v) => !v)}
      >
        <div className="space-y-5">
          {climateLoading && !climateSnapshot && (
            <p className="text-sm text-fg-muted">{t('weather.climateLoading')}</p>
          )}
          <InlineError>{climateError && !climateSnapshot ? climateError : null}</InlineError>
          {climateSnapshot && (
            <ClimateBody
              snapshot={climateSnapshot}
              scenario={climateScenario}
              onScenarioChange={setClimateScenario}
            />
          )}
        </div>
      </CollapsibleSection>
    </section>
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

export function ClimateBody({ snapshot, scenario, onScenarioChange }: ClimateBodyProps) {
  const { t } = useTranslation();
  // Vergangenheit ist ein fester Ortswert: immer aus dem Basis-Szenario, damit die
  // Szenario-Knöpfe sichtbar nur die Zukunfts-Projektion ändern, nie den Verlauf bis
  // 2020 oder den 1980→2010-Vergleich. Die Zukunfts-Linie startet am selben festen
  // 2010-Anker, sodass die drei Szenarien von einem gemeinsamen Punkt aus auffächern.
  const baselineDecades = useMemo(
    () => climateDecadeAverages(snapshot.series[CLIMATE_PAST_BASELINE]),
    [snapshot],
  );
  const scenarioDecades = useMemo(
    () => climateDecadeAverages(snapshot.series[scenario]),
    [snapshot, scenario],
  );
  const past = useMemo(
    () => baselineDecades.filter((d) => d.startYear < 2020),
    [baselineDecades],
  );
  const future = useMemo(
    () => [
      ...baselineDecades.filter((d) => d.startYear === 2010),
      ...scenarioDecades.filter((d) => d.startYear >= 2020),
    ],
    [baselineDecades, scenarioDecades],
  );
  const dec1980 = past.find((d) => d.startYear === 1980);
  const dec2010 = past.find((d) => d.startYear === 2010);

  return (
    <>
      {/* Vergangenheit — Dekaden-Vergleich Temperatur */}
      <div>
        <h4 className="text-xs font-semibold text-fg-muted mb-1">
          {t('weather.climateHistoryTitle')}
        </h4>
        {dec1980 && dec2010 && (
          <p className="text-xs text-fg-muted mb-2">
            {t('weather.climateHistoryNote', {
              from: formatDecimal(dec1980.temperatureMean, 1),
              to: formatDecimal(dec2010.temperatureMean, 1),
              delta: formatDecimal(dec2010.temperatureMean - dec1980.temperatureMean, 1),
            })}
          </p>
        )}
        <ClimateLineChart
          points={past.map((d) => ({ x: d.startYear, y: d.temperatureMean }))}
          unit="°C"
          tone="amber"
          ariaLabel={t('weather.climateHistoryTitle')}
        />
      </div>

      {/* Niederschlag */}
      <div>
        <h4 className="text-xs font-semibold text-fg-muted mb-1">
          {t('weather.climatePrecipTitle')}
        </h4>
        <ClimateLineChart
          points={past.map((d) => ({ x: d.startYear, y: d.precipitationSum / 10 }))}
          unit="mm"
          tone="cyan"
          ariaLabel={t('weather.climatePrecipTitle')}
        />
      </div>

      {/* Zukunft — Szenario-Picker + Linie */}
      <div>
        <h4 className="text-xs font-semibold text-fg-muted mb-2">{t('weather.climateFutureTitle')}</h4>
        {/* Auswahl aus dem Baustein (0.1.15) statt selbst gebauter Pillen — die
            eigenen waren 28 px hoch und rissen damit das Touch-Ziel (EAA). */}
        <ChoicePills
          options={CLIMATE_SCENARIOS.map((s) => ({
            value: s,
            label: t(`weather.climateScenarios.${s}`),
          }))}
          value={scenario}
          onChange={onScenarioChange}
          ariaLabel={t('weather.climateScenarioGroup')}
          className="mb-2"
        />
        <ClimateLineChart
          points={future.map((d) => ({ x: d.startYear, y: d.temperatureMean }))}
          unit="°C"
          tone="pink"
          ariaLabel={t('weather.climateFutureTitle')}
          highlightFrom={2020}
        />
        <p className="text-[10px] text-fg-muted mt-2 leading-relaxed">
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

/**
 * Die Linien-Farbe kommt aus der Icon-Palette (0.1.2) — drei gleichwertige
 * Reihen nebeneinander, keine Skala mit Reihenfolge (dafür siehe die beiden
 * Norm-Skalen ganz oben). Bewusst KEIN freier Farb-Prop: sonst wären die harten
 * Farben nur umgezogen statt abgelöst.
 */
type ChartTone = 'amber' | 'cyan' | 'pink';

const CHART_LINE: Record<ChartTone, string> = {
  amber: 'var(--icon-amber)',
  cyan: 'var(--icon-cyan)',
  pink: 'var(--icon-pink)',
};

interface ChartProps {
  points: ChartPoint[];
  unit: string;
  tone: ChartTone;
  ariaLabel: string;
  highlightFrom?: number;
}

function ClimateLineChart({ points, unit, tone, ariaLabel, highlightFrom }: ChartProps) {
  const { t } = useTranslation();
  const color = CHART_LINE[tone];
  const valid = points.filter((p) => Number.isFinite(p.y));
  if (valid.length < 2) {
    return (
      <p className="text-xs text-fg-muted italic">
        {t('weather.climateNoData')}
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
          {/* Gitter ist Beiwerk → Rand-Rolle; die Zahlen sind Information und
              tragen darum die geklemmte Text-Rolle (0.1.2). Vorher standen hier
              feste Grautöne: im Hell-Modus lagen die Achsen-Zahlen bei ~2,2:1. */}
          <line
            x1={padL}
            x2={w - padR}
            y1={toY(v)}
            y2={toY(v)}
            stroke="var(--line)"
            strokeWidth={1}
            strokeDasharray={i === 1 ? '2 3' : ''}
          />
          <text
            x={padL - 4}
            y={toY(v) + 3}
            textAnchor="end"
            fontSize={9}
            fill="var(--text-muted)"
          >
            {formatDecimal(v, 1)}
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
          fill={color}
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
          fill="var(--text-muted)"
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

      <text x={w - padR} y={padT + 8} textAnchor="end" fontSize={9} fill="var(--text-muted)">
        {unit}
      </text>
    </svg>
  );
}
