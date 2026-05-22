import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Calendar, Users, LayoutGrid, User, Settings, QrCode, HeartHandshake, Cloud, Globe, HelpCircle, ShieldCheck } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useTranslation } from 'react-i18next';
import { loadFsk } from "@/app/auth/fsk";
import {
  getActiveLocation,
  loadCachedSnapshot,
  refreshLocation,
  startPolling,
  weatherCodeEmoji,
  type WeatherLocation,
  type WeatherSnapshot,
} from "@/app/lib/weather";

interface DashboardScreenProps {
  onNavigate: (screen: "menschen" | "calendar" | "community" | "discover" | "cloud") => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenWeather?: () => void;
  chatUnreadCount?: number;
}

function loadAvatar(): { avatarBase64: string | null; initials: string } {
  try {
    const profile = JSON.parse(localStorage.getItem("aregoland_profile") ?? "{}");
    const identity = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}");
    const firstName = profile.firstName ?? identity.displayName?.split(" ")[0] ?? "";
    const lastName = profile.lastName ?? identity.displayName?.split(" ").slice(1).join(" ") ?? "";
    const i1 = (firstName[0] ?? "").toUpperCase();
    const i2 = (lastName[0] ?? firstName[1] ?? "").toUpperCase();
    return { avatarBase64: profile.avatarBase64 ?? null, initials: i1 + i2 };
  } catch { return { avatarBase64: null, initials: "" }; }
}

export default function DashboardScreen({ onNavigate, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenWeather, chatUnreadCount = 0 }: DashboardScreenProps) {
  const [avatar, setAvatar] = useState(loadAvatar);
  const [worldToast, setWorldToast] = useState(false);
  const [fskUnverified, setFskUnverified] = useState(() => {
    const fsk = loadFsk();
    return !fsk?.verified;
  });
  const [weatherLoc, setWeatherLoc] = useState<WeatherLocation | null>(() => getActiveLocation());
  const [weatherSnap, setWeatherSnap] = useState<WeatherSnapshot | null>(() => {
    const loc = getActiveLocation();
    return loc ? loadCachedSnapshot(loc.id) : null;
  });

  useEffect(() => {
    const refresh = () => setAvatar(loadAvatar());
    const refreshFsk = () => { const fsk = loadFsk(); setFskUnverified(!fsk?.verified); };
    window.addEventListener("storage", refresh);
    window.addEventListener("aregoland-profile-updated", refresh);
    window.addEventListener("storage", refreshFsk);
    window.addEventListener("aregoland-fsk-updated", refreshFsk);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("aregoland-profile-updated", refresh);
      window.removeEventListener("storage", refreshFsk);
      window.removeEventListener("aregoland-fsk-updated", refreshFsk);
    };
  }, []);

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

  useEffect(() => {
    if (!weatherLoc) return;
    // Cache zeigen, im Hintergrund frischen Forecast holen; Polling kümmert
    // sich um den 15-Minuten-Takt.
    refreshLocation(weatherLoc).then((snap) => setWeatherSnap(snap)).catch(() => {});
    startPolling(weatherLoc.id);
  }, [weatherLoc?.id]);

  const openFskVerify = () => {
    onOpenSettings();
    setTimeout(() => window.dispatchEvent(new CustomEvent("aregoland-open-fsk")), 0);
  };
  const { t } = useTranslation();
  const TILES = [
    {
      id: "menschen",
      label: t('dashboard.menschen'),
      icon: Users,
      color: "bg-pink-600",
    },
    {
      id: "calendar",
      label: t('dashboard.calendar'),
      icon: Calendar,
      color: "bg-purple-600",
    },
    {
      id: "community",
      label: t('dashboard.spacesLabel'),
      icon: LayoutGrid,
      color: "bg-orange-600",
    },
    {
      id: "world",
      label: t('dashboard.world'),
      icon: Globe,
      color: "bg-emerald-600",
      disabled: true,
    },
    {
      id: "discover",
      label: t('dashboard.discover'),
      icon: HeartHandshake,
      color: "bg-indigo-600",
    },
    {
      id: "cloud",
      label: t('dashboard.cloud'),
      icon: Cloud,
      color: "bg-teal-600",
      disabled: false,
    },
  ];

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans overflow-hidden">
      {/* Header */}
      <header className="px-6 py-6 flex items-center justify-between bg-gray-900 z-20 gap-3">
        {/* 1306: Wetter-Mini-Anzeige links — Klick öffnet WeatherScreen.
            Fällt zurück auf Aufruf-Hinweis, wenn noch kein Standort gewählt ist. */}
        <button
          onClick={() => onOpenWeather?.()}
          aria-label={
            weatherLoc && weatherSnap
              ? t('dashboard.weatherAriaWithData', {
                  city: weatherLoc.name,
                  temp: Math.round(weatherSnap.current.temperature),
                })
              : t('dashboard.weatherAriaSetup')
          }
          className="flex items-center gap-3 px-3 py-2 -ml-3 rounded-2xl text-left hover:bg-white/5 transition-colors min-h-[44px] focus-visible:ring-2 focus-visible:ring-blue-500 max-w-[70%]"
        >
          {weatherLoc && weatherSnap ? (
            <>
              <span className="text-3xl shrink-0" aria-hidden="true">
                {weatherCodeEmoji(weatherSnap.current.weatherCode, weatherSnap.current.isDay)}
              </span>
              <div className="min-w-0">
                <p className="text-xl font-bold text-white leading-tight">
                  {Math.round(weatherSnap.current.temperature)}°
                </p>
                <p className="text-xs text-gray-400 truncate">{weatherLoc.name}</p>
              </div>
            </>
          ) : (
            <>
              <span className="text-3xl shrink-0" aria-hidden="true">🌤️</span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white leading-tight">
                  {t('dashboard.weatherTeaserTitle')}
                </p>
                <p className="text-xs text-gray-400 truncate">
                  {t('dashboard.weatherTeaserHint')}
                </p>
              </div>
            </>
          )}
        </button>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="relative w-11 h-11 rounded-full overflow-hidden border-2 border-gray-700 hover:border-blue-500 transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/50 cursor-pointer bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
              {avatar.avatarBase64 ? (
                <img src={avatar.avatarBase64} alt="Profil" className="w-full h-full object-cover" />
              ) : (
                <span className="text-sm font-bold text-white select-none">{avatar.initials}</span>
              )}
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content 
              className="min-w-[220px] bg-gray-800 rounded-xl shadow-2xl p-2 border border-gray-700 data-[side=top]:animate-slideDownAndFade data-[side=right]:animate-slideLeftAndFade data-[side=bottom]:animate-slideUpAndFade data-[side=left]:animate-slideRightAndFade z-50 mr-6"
              sideOffset={5}
              align="end"
            >
              <DropdownMenu.Label className="px-2 py-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                {t('common.myAccount')}
              </DropdownMenu.Label>
              
              <DropdownMenu.Item 
                onClick={onOpenProfile}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <User size={18} />
                <span className="font-medium">{t('common.profile')}</span>
              </DropdownMenu.Item>
              
              <DropdownMenu.Item 
                onClick={onOpenQRCode}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <QrCode size={18} />
                <span className="font-medium">{t('common.qrCode')}</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                onClick={onOpenSettings}
                className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
              >
                <Settings size={18} />
                <span className="font-medium">{t('common.settings')}</span>
              </DropdownMenu.Item>

              {onOpenHelp && (
                <DropdownMenu.Item
                  onClick={onOpenHelp}
                  className="group flex items-center gap-3 px-3 py-2.5 text-sm text-gray-200 rounded-lg hover:bg-blue-600 hover:text-white outline-none cursor-pointer transition-colors"
                >
                  <HelpCircle size={18} />
                  <span className="font-medium">{t('common.help')}</span>
                </DropdownMenu.Item>
              )}

            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </header>

      {/* World Toast */}
      <AnimatePresence>
        {worldToast && (
          <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-emerald-600 text-white px-5 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-sm font-medium"
          >
            <Globe size={16} /> {t('dashboard.worldComingSoonToast')}
          </motion.div>
        )}
      </AnimatePresence>

      {/* FSK-0-Banner — Aufgabe 1289: Kind/Erwachsener bestätigt sein Alter selbst über die EUDI-Verifizierungs-Karte (heute Mock-Hash). */}
      {fskUnverified && (
        <button
          onClick={openFskVerify}
          aria-label={t('dashboard.fskUnverifiedBannerAria')}
          className="mx-4 mb-2 mt-1 rounded-2xl border border-orange-500/30 bg-orange-500/10 px-4 py-3 flex items-center gap-3 text-left hover:bg-orange-500/15 focus-visible:ring-2 focus-visible:ring-orange-400 transition-colors"
        >
          <div className="bg-orange-500/20 p-2 rounded-lg text-orange-400 shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-orange-200">{t('dashboard.fskUnverifiedBannerTitle')}</p>
            <p className="text-xs text-orange-100/90 leading-snug">{t('dashboard.fskUnverifiedBannerHint')}</p>
          </div>
        </button>
      )}

      {/* Grid Content */}
      <div className="flex-1 px-4 py-2 overflow-y-auto">
        <div className="flex flex-col max-w-lg mx-auto pb-8">
          <div className="grid grid-cols-2 gap-4 content-start">
            {TILES.map((tile, index) => {
              const isDisabled = tile.disabled;
              return (
              <motion.button
                key={tile.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: index * 0.1 }}
                whileHover={{ scale: isDisabled ? 1 : 1.02 }}
                whileTap={{ scale: isDisabled ? 1 : 0.95 }}
                onClick={() => {
                  if (tile.disabled) {
                    setWorldToast(true);
                    setTimeout(() => setWorldToast(false), 2500);
                    return;
                  }
                  onNavigate(tile.id as any);
                }}
                className={`flex flex-col items-center justify-center p-6 rounded-3xl bg-gray-800 border transition-colors shadow-lg group aspect-[4/5] relative overflow-hidden ${tile.disabled ? "opacity-50 cursor-default border-gray-700" : "border-gray-700 hover:bg-gray-750"}`}
              >
                {/* Background Glow */}
                <div className={`absolute inset-0 opacity-0 group-hover:opacity-10 transition-opacity duration-500 bg-gradient-to-br from-white to-transparent`} />

                {tile.disabled && (
                  <span className="absolute top-3 right-3 px-2 py-0.5 bg-gray-700 text-gray-300 text-[10px] font-semibold uppercase tracking-wider rounded-full">
                    {t('dashboard.comingSoon')}
                  </span>
                )}
                <div className={`relative p-5 rounded-2xl mb-4 ${tile.color} shadow-lg shadow-black/20 text-white`}>
                  <tile.icon size={32} />
                  {tile.id === 'menschen' && chatUnreadCount > 0 && (
                    <span className="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 flex items-center justify-center bg-red-500 text-white text-xs font-bold rounded-full shadow-lg">
                      {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                    </span>
                  )}
                </div>
                <span className="text-lg font-bold text-gray-100">{tile.label}</span>
              </motion.button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
