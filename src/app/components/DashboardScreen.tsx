import { useState, useEffect, useMemo } from "react";
import { showAppToast } from "@/app/lib/app-toast";
import { motion } from "@/app/components/ui/motion";
import { BookHeart, Calendar, Users, LayoutGrid, HeartHandshake, Cloud, Globe, Euro, Vault, CookingPot, type LucideIcon } from "lucide-react";
import CircleOfPeople from "./icons/CircleOfPeople";
import { useTranslation } from "@/i18n/react";
import {
  getActiveLocation,
  isSnapshotStale,
  loadCachedSnapshot,
  loadWeatherHeaderHours,
  locationDisplayName,
  startPolling,
  upcomingHours,
  weatherCodeEmoji,
  type WeatherLocation,
  type WeatherSnapshot,
} from "@/app/lib/weather";
import { appLocale } from "@/app/lib/clock-format";
import {
  loadDashboardTilePrefs,
  loadDashboardColumns,
  DASHBOARD_COLUMNS_EVENT,
  DASHBOARD_TILES_EVENT,
  isDashboardStorageKey,
  type DashboardColumns,
  type DashboardTileId,
  type DashboardTilePref,
} from "@/app/lib/dashboard-tiles";
import { isTileShown, useTileGateTick } from "@/app/lib/tile-gate";
import { MODULE_COLORS } from "@/app/lib/module-colors";
import { TILE_ICON_SET, TONE_SOLID, TONE_RING, getAllTileImages, TILE_IMAGE_EVENT } from "@/app/lib/tile-personalization";
import { loadIdentity } from "@/app/auth/identity";
import AppHeader from "./AppHeader";
import Badge from "./Badge";

/**
 * Nur die Stunde aus einem ISO-Zeitstempel für die kompakte Kopf-Vorschau.
 * Die Open-Meteo-Zeitstempel (timezone=auto) tragen die Stunde bereits als
 * Orts-Lokalzeit OHNE Offset-Suffix (z.B. "2026-06-27T14:00"). Direkt aus dem
 * String ziehen statt über `new Date(iso)` — letzteres läse die Stunde als
 * Geräte-Lokalzeit und verschöbe sie bei abweichender Zeitzone (Audit 586s).
 * The hour is then written in the UI language („14 Uhr", „2 PM") by formatting
 * it as a UTC instant in UTC — no device offset can move it.
 */
function formatHeaderHour(iso: string): string {
  const m = /T(\d{2})/.exec(iso);
  if (!m) return iso;
  return new Date(Date.UTC(2000, 0, 1, Number(m[1]))).toLocaleTimeString(appLocale(), {
    hour: "numeric",
    timeZone: "UTC",
  });
}

interface DashboardScreenProps {
  onNavigate: (screen: "menschen" | "calendar" | "kreis" | "diary" | "community" | "discover" | "world" | "cloud" | "money" | "passwords" | "cooking") => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenWeather?: () => void;
  /** Ungelesene über ALLE Chats — der Zähler an der Menschen-Kachel. */
  chatUnreadCount?: number;
  /**
   * Ungelesene aus den GRUPPEN-Chats — der Zähler an der Kreis-Kachel
   * (Forgejo #98). Bewusst eine eigene Zahl: bestehende Gruppen laufen auch in
   * der Menschen-Liste mit, die Menschen-Kachel zählt also weiter alles.
   * 3642x: `null` while the core's cards module (card 11) loads — then no
   * number stands at the tile, never a wrong one (card 0.134.5).
   */
  kreisUnreadCount?: number | null;
}

export default function DashboardScreen({ onNavigate, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenWeather, chatUnreadCount = 0, kreisUnreadCount = 0 }: DashboardScreenProps) {
  const [weatherLoc, setWeatherLoc] = useState<WeatherLocation | null>(() => getActiveLocation());
  const [weatherSnap, setWeatherSnap] = useState<WeatherSnapshot | null>(() => {
    const loc = getActiveLocation();
    return loc ? loadCachedSnapshot(loc.id) : null;
  });
  // 438: Anzahl der Stunden-Vorschau im Kopf (0 = aus). Gepflegt in „Startseite
  // → Wetter-Anzeige", pro Gerät in localStorage.
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? null, []);
  const [headerHours, setHeaderHours] = useState<number>(() => loadWeatherHeaderHours(deviceId));

  // 1306: Wetter-Mini-Anzeige im Header. Aktiven Standort beobachten,
  // Snapshot aus Cache zeigen, im Hintergrund refresh + Polling starten.
  useEffect(() => {
    const apply = () => {
      const loc = getActiveLocation();
      setWeatherLoc(loc);
      setWeatherSnap(loc ? loadCachedSnapshot(loc.id) : null);
    };
    apply();
    const onSnap = (e: Event) => {
      const ev = e as CustomEvent<{ locationId: string }>;
      const loc = getActiveLocation();
      if (loc && ev.detail?.locationId === loc.id) {
        setWeatherSnap(loadCachedSnapshot(loc.id));
      }
    };
    window.addEventListener("aregoland-weather-locations-changed", apply);
    window.addEventListener("aregoland-weather-active-changed", apply);
    window.addEventListener("aregoland-weather-snapshot-changed", onSnap);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener("aregoland-weather-locations-changed", apply);
      window.removeEventListener("aregoland-weather-active-changed", apply);
      window.removeEventListener("aregoland-weather-snapshot-changed", onSnap);
      window.removeEventListener("storage", apply);
    };
  }, []);

  // 438: Vorschau-Stunden-Einstellung beobachten.
  useEffect(() => {
    const apply = () => setHeaderHours(loadWeatherHeaderHours(deviceId));
    window.addEventListener("aregoland-weather-header-hours-changed", apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener("aregoland-weather-header-hours-changed", apply);
      window.removeEventListener("storage", apply);
    };
  }, [deviceId]);

  useEffect(() => {
    if (!weatherLoc) return;
    // Cache zeigt sofort; startPolling holt direkt einen frischen Forecast
    // (sofortiger Tick beim Start, übersprungen wenn der Cache jünger als
    // 5 Minuten ist) und danach im 15-Minuten-Takt. Den
    // gefrischten Snapshot bekommt die Mini-Anzeige über das
    // `aregoland-weather-snapshot-changed`-Event (onSnap oben). Bewusst KEIN
    // zweiter expliziter refreshLocation hier — das würde pro Mount/Standort-
    // Wechsel einen doppelten Forecast-Aufruf auslösen (Audit 101/3.4).
    // Released on location change and unmount: a place no longer shown is no
    // longer polled (its coordinates stop going to Open-Meteo).
    return startPolling(weatherLoc.id);
  }, [weatherLoc?.id]);

  const { t } = useTranslation();

  // 1322: Sichtbarkeit und Reihenfolge der Kacheln werden in „Mein Konto →
  // Einstellungen → Startseite" gepflegt und in localStorage gespeichert.
  // Default = alle sichtbar, Reihenfolge wie DASHBOARD_TILE_DEFAULT_ORDER
  // (dashboard-tiles.ts).
  const [tilePrefs, setTilePrefs] = useState<DashboardTilePref[]>(() => loadDashboardTilePrefs());
  useEffect(() => {
    const apply = () => setTilePrefs(loadDashboardTilePrefs());
    // Other tabs: only our own keys re-parse the list (2942k).
    const onStorage = (e: StorageEvent) => { if (isDashboardStorageKey(e.key)) apply(); };
    window.addEventListener(DASHBOARD_TILES_EVENT, apply);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DASHBOARD_TILES_EVENT, apply);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // 725: Raster-Spaltenzahl (2 oder 3), gepflegt unter Erscheinungsbild, pro
  // Gerät gespeichert. Live über das Spalten-Event beobachten.
  const [columns, setColumns] = useState<DashboardColumns>(() => loadDashboardColumns());
  useEffect(() => {
    const apply = () => setColumns(loadDashboardColumns());
    const onStorage = (e: StorageEvent) => { if (isDashboardStorageKey(e.key)) apply(); };
    window.addEventListener(DASHBOARD_COLUMNS_EVENT, apply);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DASHBOARD_COLUMNS_EVENT, apply);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Which tiles this account may see at all — the guardian's World lever (694),
  // the House tile for an account that can join no house (1129b) and the age
  // level per tile (1057d) — is ONE gate (`tile-gate.ts`, 2942j), the same one
  // that guards start screen, remembered spot and notification start. The tick
  // forces the tile list to be recomputed when an input of the gate changes —
  // the gate reads the localStorage mirror, which React cannot observe.
  const gateTick = useTileGateTick();

  const TILE_CATALOG: Record<DashboardTileId, { label: string; icon: LucideIcon; color: string; ring: string; disabled?: boolean; comingSoonToastKey?: string }> = {
    menschen:  { label: t('dashboard.menschen'),     icon: Users,          color: MODULE_COLORS.menschen.bg,  ring: MODULE_COLORS.menschen.ring },
    calendar:  { label: t('dashboard.calendar'),     icon: Calendar,       color: MODULE_COLORS.calendar.bg,  ring: MODULE_COLORS.calendar.ring },
    kreis:     { label: t('dashboard.kreis'),        icon: CircleOfPeople, color: MODULE_COLORS.kreis.bg,     ring: MODULE_COLORS.kreis.ring },
    diary:     { label: t('dashboard.diary'),        icon: BookHeart,      color: MODULE_COLORS.diary.bg,     ring: MODULE_COLORS.diary.ring },
    community: { label: t('dashboard.spacesLabel'),  icon: LayoutGrid,     color: MODULE_COLORS.community.bg, ring: MODULE_COLORS.community.ring },
    world:     { label: t('dashboard.world'),        icon: Globe,          color: MODULE_COLORS.world.bg,     ring: MODULE_COLORS.world.ring },
    discover:  { label: t('dashboard.discover'),     icon: HeartHandshake, color: MODULE_COLORS.discover.bg,  ring: MODULE_COLORS.discover.ring },
    money:     { label: t('dashboard.pay'),          icon: Euro,           color: MODULE_COLORS.money.bg,     ring: MODULE_COLORS.money.ring },
    cloud:     { label: t('dashboard.cloud'),        icon: Cloud,          color: MODULE_COLORS.cloud.bg,     ring: MODULE_COLORS.cloud.ring },
    cooking:   { label: t('dashboard.cooking'),      icon: CookingPot,     color: MODULE_COLORS.cooking.bg,   ring: MODULE_COLORS.cooking.ring },
    passwords: { label: t('dashboard.passwords'),    icon: Vault,          color: MODULE_COLORS.passwords.bg, ring: MODULE_COLORS.passwords.ring },
  };

  // 438: Stunden-Vorschau für den Kopf. Nur wenn ein Snapshot da ist und der
  // Nutzer die Vorschau nicht auf 0 (aus) gestellt hat.
  const headerForecast = useMemo(
    () => (weatherSnap ? upcomingHours(weatherSnap, headerHours) : []),
    [weatherSnap, headerHours],
  );

  // 725: Eigene Kachel-Bilder (IndexedDB). Bei Änderung neu laden.
  const [tileImages, setTileImages] = useState<Partial<Record<DashboardTileId, string>>>({});
  // 2942k: only the images of tiles that are shown and carry one are loaded.
  const imageTileIds = tilePrefs
    .filter((p) => p.visible && p.hasImage)
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    let alive = true;
    const ids = imageTileIds ? (imageTileIds.split(",") as DashboardTileId[]) : [];
    const load = () => { getAllTileImages(ids).then((m) => { if (alive) setTileImages(m); }); };
    load();
    window.addEventListener(TILE_IMAGE_EVENT, load);
    return () => { alive = false; window.removeEventListener(TILE_IMAGE_EVENT, load); };
  }, [imageTileIds]);
  // A stored image the browser cannot decode (broken or mislabelled file) falls
  // back to the tile's icon and colour instead of leaving an empty surface.
  // A new image set (event above) gets a fresh chance.
  const [brokenImages, setBrokenImages] = useState<ReadonlySet<DashboardTileId>>(() => new Set());
  useEffect(() => { setBrokenImages(new Set()); }, [tileImages]);
  const markImageBroken = (id: DashboardTileId) =>
    setBrokenImages((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));

  /**
   * Der Ungelesen-Stand EINER Kachel. Nur die beiden Kacheln, hinter denen
   * Chats liegen, tragen einen Zähler: Menschen (alle Chats) und Kreis (nur die
   * Gruppen-Chats, Forgejo #98). Alles andere bleibt ohne.
   */
  const tileUnread = (id: DashboardTileId): number =>
    id === 'menschen' ? chatUnreadCount : id === 'kreis' ? (kreisUnreadCount ?? 0) : 0;

  const TILES = useMemo(
    () =>
      tilePrefs
        .filter((p) => p.visible)
        // Kacheln, die das Tor nicht zeigt, werden GAR NICHT gerendert — kein
        // graues Feld, kein „ab 18". NICHT über `tile.disabled` lösen: das malt
        // eine graue Kachel mit „Demnächst"-Schildchen und ist für FSK
        // ausdrücklich verboten.
        .filter((p) => isTileShown(p.id))
        // 725: Personalisierung anwenden — eigener Name/Ton/Symbol/Bild
        // überschreibt den Modul-Standard.
        .map((p) => {
          const base = TILE_CATALOG[p.id];
          return {
            id: p.id,
            disabled: base.disabled,
            comingSoonToastKey: base.comingSoonToastKey,
            label: p.customLabel?.trim() || base.label,
            icon: p.customIcon ? TILE_ICON_SET[p.customIcon] : base.icon,
            color: p.customTone ? TONE_SOLID[p.customTone] : base.color,
            ring: p.customTone ? TONE_RING[p.customTone] : base.ring,
            image: p.hasImage && !brokenImages.has(p.id) ? (tileImages[p.id] ?? null) : null,
          };
        }),
    // TILE_CATALOG hängt nur von t() ab, das sich bei Sprach-Wechsel ändert
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tilePrefs, t, tileImages, brokenImages, gateTick],
  );

  // 438 / audit 2942g: a stand older than three hours is dimmed and says when
  // it is from — after days offline „18°" must not read as the weather now.
  const weatherStale = weatherSnap ? isSnapshotStale(weatherSnap) : false;
  const weatherName = weatherLoc ? locationDisplayName(weatherLoc, t) : "";
  const weatherWhen = weatherSnap
    ? (() => {
        const at = new Date(weatherSnap.fetchedAt);
        const sameDay = at.toDateString() === new Date().toDateString();
        return at.toLocaleString(appLocale(), sameDay
          ? { hour: "2-digit", minute: "2-digit" }
          : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      })()
    : "";

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      {/* 1309: Dashboard nutzt jetzt denselben `AppHeader` wie alle anderen Screens.
          Kein Pfeil-zurück (Startbildschirm). Wetter-Mini-Anzeige (1306) sitzt im
          `leadingContent`-Slot. Avatar-Maße und Dropdown-Inhalt kommen vom AppHeader. */}
      <AppHeader
        showBack={false}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        leadingContent={
          <button
            onClick={() => onOpenWeather?.()}
            aria-label={
              weatherLoc && weatherSnap
                ? weatherStale
                  ? t('dashboard.weatherAriaStale', {
                      city: weatherName,
                      temp: Math.round(weatherSnap.current.temperature),
                      when: weatherWhen,
                    })
                  : t('dashboard.weatherAriaWithData', {
                      city: weatherName,
                      temp: Math.round(weatherSnap.current.temperature),
                    })
                : t('dashboard.weatherAriaSetup')
            }
            className="flex items-center gap-3 px-2 py-1 -ms-2 rounded-2xl text-start hover:bg-fg/5 transition-colors min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-w-full min-w-0"
          >
            {weatherLoc && weatherSnap ? (
              <>
                <span className={`text-2xl shrink-0 ${weatherStale ? "opacity-50" : ""}`} aria-hidden="true">
                  {weatherCodeEmoji(weatherSnap.current.weatherCode, weatherSnap.current.isDay)}
                </span>
                <div className="min-w-0 shrink">
                  <p className={`text-base font-bold text-fg leading-tight ${weatherStale ? "opacity-50" : ""}`}>
                    {Math.round(weatherSnap.current.temperature)}°
                  </p>
                  <p className="text-[11px] text-fg-muted truncate">
                    {weatherStale
                      ? t('dashboard.weatherStaleCity', { city: weatherName, when: weatherWhen })
                      : weatherName}
                  </p>
                </div>
                {/* 438: Kompakte Vorschau der nächsten Stunden. Anzahl per
                    Einstellung „Startseite → Wetter-Anzeige" (0 = aus). Teil des
                    Wetter-Knopfes — Tippen öffnet ebenfalls den Wetter-Screen. */}
                {headerForecast.length > 0 && (
                  <div
                    className="flex items-center gap-2 ms-1 min-w-0 overflow-hidden"
                    aria-hidden="true"
                  >
                    <span className="w-px self-stretch my-1 bg-line shrink-0" />
                    {headerForecast.map((h) => (
                      <div key={h.iso} className="flex flex-col items-center leading-none shrink-0">
                        <span className="text-[9px] text-fg-muted tabular-nums">
                          {formatHeaderHour(h.iso)}
                        </span>
                        <span className="text-base">{weatherCodeEmoji(h.weatherCode, h.isDay)}</span>
                        <span className="text-[10px] font-semibold text-fg tabular-nums">
                          {Math.round(h.temperature)}°
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <span className="text-2xl shrink-0" aria-hidden="true">🌤️</span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-fg leading-tight truncate">
                    {t('dashboard.weatherTeaserTitle')}
                  </p>
                  <p className="text-[11px] text-fg-muted truncate">
                    {t('dashboard.weatherTeaserHint')}
                  </p>
                </div>
              </>
            )}
          </button>
        }
      />


      {/* Grid Content */}
      <div className="flex-1 px-4 py-2 overflow-y-auto">
        <div className="flex flex-col max-w-lg mx-auto pb-8">
          {/* Every tile hidden: say where they come back instead of an empty grid. */}
          {TILES.length === 0 && (
            <p className="mt-8 px-2 text-sm text-fg-muted text-center leading-relaxed">
              {t('dashboard.noTilesHint')}
            </p>
          )}
          {/* 725: Raster 2 oder 3 Spalten (Nutzer-Wahl unter Erscheinungsbild).
              Bei 3 Spalten enger + kleinere Icon-/Schriftmaße, damit die Kacheln
              nicht überquellen. */}
          <div className={`grid ${columns === 3 ? "grid-cols-3 gap-3" : "grid-cols-2 gap-4"} content-start`}>
            {TILES.map((tile, index) => {
              const isDisabled = tile.disabled;
              const three = columns === 3;
              return (
              <motion.button
                key={tile.id}
                // 448cc: Unsichtbarer Test-Anker an der Start-Kachel. Tests hängen
                // an der stabilen Kachel-ID (`menschen`/`community`/…) statt am
                // deutschen Knopf-Namen — eine Kachel-Beschriftung darf einen Test
                // nie wieder fälschlich rot färben (Test-Härtung aus Audit 448be,
                // Punkt C). Für Nutzer unsichtbar: data-testid ist nur ein DOM-
                // Attribut ohne Optik/Verhalten (kein Text, kein a11y-Effekt).
                data-testid={`dashboard-tile-${tile.id}`}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: index * 0.1 }}
                whileHover={{ scale: isDisabled ? 1 : 1.02 }}
                whileTap={{ scale: isDisabled ? 1 : 0.95 }}
                onClick={() => {
                  if (tile.disabled) {
                    const toastKey = tile.comingSoonToastKey ?? 'dashboard.comingSoon';
                    showAppToast({ text: t(toastKey), type: 'info', icon: <tile.icon size={16} aria-hidden="true" />, durationMs: 2500 });
                    return;
                  }
                  onNavigate(tile.id as any);
                }}
                className={`flex flex-col items-center justify-center ${three ? "p-4" : "p-6"} rounded-3xl bg-surface border transition-colors shadow-lg group aspect-[4/5] relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 ${tile.ring} focus-visible:ring-offset-2 focus-visible:ring-offset-background ${tile.disabled ? "opacity-50 cursor-default border-line" : "border-line hover:brightness-110"}`}
              >
                {/* Background Glow */}
                <div className={`absolute inset-0 opacity-0 group-hover:opacity-10 transition-opacity duration-500 bg-gradient-to-br from-fg to-transparent`} />

                {tile.disabled && (
                  <span className="absolute top-3 end-3 px-2 py-0.5 bg-surface-2 text-fg-muted text-[10px] font-semibold uppercase tracking-wider rounded-full">
                    {t('dashboard.comingSoon')}
                  </span>
                )}
                {/* 1172k: ZWEI Ebenen statt einer — der Zähler wurde sonst
                    abgeschnitten. Er sitzt bewusst `-top-2 -end-2`, ragt also
                    über die Icon-Fläche hinaus; die trug aber `overflow-hidden`
                    (nötig, damit ein eigenes Bild die runden Ecken einhält) und
                    schnitt ihn damit ab: gemessen 80 px Inhalt in einem 72 px
                    breiten Behälter. Jetzt klammert eine Hülle OHNE Beschnitt
                    Icon-Fläche und Zähler zusammen; der Beschnitt bleibt, wo er
                    gebraucht wird — an der Icon-Fläche selbst. Gefunden vom
                    Ansichts-Modus des UI-Standard-Prüfers. */}
                <div className={`relative ${three ? "mb-3" : "mb-4"}`}>
                <div className={`rounded-2xl shadow-lg shadow-fg/20 text-fg overflow-hidden ${tile.image ? "" : tile.color} ${tile.image ? "" : three ? "p-4" : "p-5"}`}>
                  {tile.image ? (
                    // 725: Eigenes Bild — füllt die quadratische Icon-Fläche.
                    <img
                      src={tile.image}
                      alt=""
                      aria-hidden="true"
                      onError={() => markImageBroken(tile.id)}
                      className={`${three ? "w-[58px] h-[58px]" : "w-[72px] h-[72px]"} object-cover`}
                    />
                  ) : (
                    <tile.icon size={three ? 26 : 32} aria-hidden="true" />
                  )}
                </div>
                  {/* Ungelesen-Zähler an der Kachel — Menschen zählt ALLE Chats,
                      Kreis nur die Gruppen (Forgejo #98: „auch nichts auf Kachel
                      selbst"). Baustein `Badge form="count"` (0.1.39) statt der
                      früher hier selbst gebauten Pille; er nennt seinen Stand
                      selbst in Worten (`ariaLabel`), die Zahl ist also nicht
                      mehr stumm. */}
                  {tileUnread(tile.id) > 0 && (
                    <Badge
                      form="count"
                      tone="danger"
                      count={tileUnread(tile.id)}
                      ariaLabel={t('dashboard.unreadAria', { count: tileUnread(tile.id) })}
                      className="absolute -top-2 -end-2 shadow-lg"
                    />
                  )}
                </div>
                <span className={`${three ? "text-sm" : "text-lg"} font-bold text-fg text-center leading-tight`}>{tile.label}</span>
              </motion.button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
