import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from 'react-i18next';
import { Bell, Shield, ChevronRight, Smartphone, Baby, Lock, X, Users, Calendar, LayoutGrid, LayoutDashboard, Globe, HeartHandshake, Euro, Ban, Search, FileText } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import { loadIdentity } from "@/app/auth/identity";
import { listProfiles, getActiveProfileId } from "@/app/lib/profiles";
import { loadFsk } from "@/app/auth/fsk";
import { listSoftBlocks, formatBlockExpiry, type SoftBlock } from "@/app/lib/soft-blocks";
import { listSpaceBansForUser, type SpaceBan } from "@/app/lib/space-bans";

import AppSettingsTab from "./settings/AppSettingsTab";
import AppLockTab from "./settings/AppLockTab";
import NotificationsTab from "./settings/NotificationsTab";
import StartScreenSettingsTab from "./settings/StartScreenSettingsTab";
import PrivacyTab from "./settings/PrivacyTab";
import FskTab from "./settings/FskTab";
import FamilyTab from "./settings/FamilyTab";
import DevicesTab from "./settings/DevicesTab";
import ProfilesTab from "./settings/ProfilesTab";
import ModulePlaceholderTab, { type ModuleSettingsId } from "./settings/ModulePlaceholderTab";
import CalendarSettingsTab from "./settings/CalendarSettingsTab";
import CloudSettingsTab from "./settings/CloudSettingsTab";
import HausSettingsTab from "./settings/HausSettingsTab";

declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;

interface SettingsScreenProps {
  onBack: () => void;
  onResetAccount?: () => void;
  onFskUpdated?: () => void;
  onExitFskDeepLink?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenHelp?: () => void;
}

export default function SettingsScreen({ onBack, onResetAccount, onFskUpdated, onExitFskDeepLink, onOpenProfile, onOpenQRCode, onOpenHelp }: SettingsScreenProps) {
  const [activeSubmenu, setActiveSubmenu] = useState<"main" | "app" | "privacy" | "appLock" | "family" | "notifications" | "fsk" | "devices" | "profiles" | "module" | "startScreen">("main");
  const [moduleSubmenuId, setModuleSubmenuId] = useState<ModuleSettingsId | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const { t } = useTranslation();
  // Markiert wenn FskTab via Deep-Link (Dashboard-Toast) geoeffnet wurde — Zurueck verlaesst dann Settings komplett.
  const fskOpenedViaDeepLink = useRef(false);

  // Deep-Link: Toast oeffnet FSK-Sektion
  useEffect(() => {
    const handler = () => { fskOpenedViaDeepLink.current = true; setActiveSubmenu("fsk"); };
    window.addEventListener("aregoland-open-fsk", handler);
    return () => window.removeEventListener("aregoland-open-fsk", handler);
  }, []);

  const goMain = () => { setActiveSubmenu("main"); setModuleSubmenuId(null); };

  const openModuleSettings = (id: ModuleSettingsId) => { setModuleSubmenuId(id); setActiveSubmenu("module"); };

  // Sub-Tabs koennen die Settings-Suche oeffnen — sie navigieren zurueck zum
  // Hauptmenue und aktivieren dort den Suche-Toggle.
  const openSearchFromSub = () => { goMain(); setSearchOpen(true); };

  // Einfache Substring-Suche durch die Top-Level-Sektionen des Hauptmenues.
  // Ueber Group-Header und Buttons wird beim Render mit `rowVisible`/`groupVisible`
  // gefiltert (siehe unten).
  const q = searchOpen ? searchQuery.trim().toLowerCase() : "";
  const rowVisible = (label: string) => !q || label.toLowerCase().includes(q);
  const groupVisible = (labels: string[]) => !q || labels.some(l => l.toLowerCase().includes(q));

  // Zurueck aus FskTab: bei Deep-Link direkt aus Settings raus, sonst zurueck ins Settings-Hauptmenue.
  const exitFsk = () => {
    if (fskOpenedViaDeepLink.current) {
      fskOpenedViaDeepLink.current = false;
      onExitFskDeepLink?.();
      onBack();
    } else {
      goMain();
    }
  };

  // ── Extracted tab components ──
  // Sub-Tabs tragen alle denselben AppHeader (1309). „Suche" in einem Sub-Tab
  // navigiert via `openSearchFromSub` zurueck zum Hauptmenue und aktiviert dort
  // die Suche — der Index lebt nur am Top-Level. „Mein Konto → Einstellungen"
  // im Avatar-Dropdown landet ueber `goMain` wieder im Hauptmenue.
  const subHeaderProps = {
    onOpenProfile,
    onOpenQRCode,
    onOpenSettings: goMain,
    onOpenHelp,
    onOpenSearch: openSearchFromSub,
  };
  if (activeSubmenu === "app") return <AppSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "startScreen") return <StartScreenSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "notifications") return <NotificationsTab onBack={goMain} t={t} {...subHeaderProps} />;
  if (activeSubmenu === "privacy") return <PrivacyTab onBack={goMain} t={t} onResetAccount={onResetAccount} {...subHeaderProps} />;
  if (activeSubmenu === "appLock") return <AppLockTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "fsk") return <FskTab onBack={exitFsk} t={t} onFskUpdated={onFskUpdated} {...subHeaderProps} />;
  if (activeSubmenu === "family") return <FamilyTab onBack={goMain} t={t} onFskUpdated={onFskUpdated} {...subHeaderProps} />;
  if (activeSubmenu === "devices") return <DevicesTab onBack={goMain} onNavigateFsk={() => setActiveSubmenu("fsk")} {...subHeaderProps} />;
  if (activeSubmenu === "profiles") return <ProfilesTab onBack={goMain} onNavigateFsk={() => setActiveSubmenu("fsk")} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "calendar") return <CalendarSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "cloud") return <CloudSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "spaces") return <HausSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId) return <ModulePlaceholderTab moduleId={moduleSubmenuId} onBack={goMain} t={t} {...subHeaderProps} />;

  // ── Main Settings Menu ──
  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t('settings.title')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={goMain}
        onOpenHelp={onOpenHelp}
        rightExtra={<ProfileChip onClick={() => setActiveSubmenu("profiles")} />}
        search={{
          onToggle: () => setSearchOpen(prev => {
            const next = !prev;
            if (!next) setSearchQuery("");
            return next;
          }),
          active: searchOpen,
          label: t('settings.searchToggle'),
        }}
      />

      {searchOpen && (
        <div className="px-3 py-2 bg-gray-900 border-b border-gray-800">
          <div className="relative max-w-lg mx-auto">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('settings.searchPlaceholder')}
              aria-label={t('settings.searchPlaceholder')}
              className="w-full bg-gray-800/80 border border-gray-700 rounded-xl pl-9 pr-9 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500 transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                aria-label={t('common.clear') || 'Leeren'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-white hover:bg-white/10 rounded-full transition-colors"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          {/* 1176: Aktive Soft-Blocks für den eigenen Account (nur anzeigen wenn vorhanden). */}
          <SoftBlocksSection t={t} />

          {/* Gruppe 1: Konto */}
          {groupVisible([t('settings.fskSection'), 'Geräte', 'Profile']) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupAccount')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.fskSection')) && (
              <button
                onClick={() => setActiveSubmenu("fsk")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className={`${loadFsk()?.verified ? 'bg-green-500/20' : 'bg-orange-500/20'} p-2 rounded-lg ${loadFsk()?.verified ? 'text-green-400' : 'text-orange-400'}`}>
                    <Shield size={20} />
                  </div>
                  <div>
                    <span className="font-medium">{t('settings.fskSection')}</span>
                    {!loadFsk()?.verified && (
                      <p className="text-xs text-orange-400">{t('settings.fskNotVerified')}</p>
                    )}
                  </div>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible('Geräte') && (
              <button
                onClick={() => setActiveSubmenu("devices")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Smartphone size={20} />
                  </div>
                  <span className="font-medium">Geräte</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible('Profile') && (
              <button
                onClick={() => setActiveSubmenu("profiles")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-purple-500/20 p-2 rounded-lg text-purple-400">
                    <Users size={20} />
                  </div>
                  <span className="font-medium">Profile</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 2: Privatsphaere & Sicherheit
              1352: „Backup & Wiederherstellung" und „Meine Daten & Speicher" sind
              ins Wolke-Modul gewandert. Gefahrenzone wandert in Datenschutz. */}
          {groupVisible([t('settings.privacy'), 'App-Sperre']) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupPrivacy')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.privacy')) && (
              <button
                onClick={() => setActiveSubmenu("privacy")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-green-500/20 p-2 rounded-lg text-green-400">
                    <Shield size={20} />
                  </div>
                  <span className="font-medium">{t('settings.privacy')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible('App-Sperre') && (
              <button
                onClick={() => setActiveSubmenu("appLock")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
                aria-label="App-Sperre öffnen"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Lock size={20} />
                  </div>
                  <span className="font-medium">App-Sperre</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 3: App */}
          {groupVisible([t('settings.appSettings'), t('settings.notifications'), t('startScreen.tabTitle'), t('dashboard.menschen'), t('dashboard.calendar'), t('dashboard.spacesLabel'), t('dashboard.world'), t('dashboard.discover'), t('dashboard.pay'), t('dashboard.cloud')]) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupApp')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.appSettings')) && (
              <button
                onClick={() => setActiveSubmenu("app")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Smartphone size={20} />
                  </div>
                  <span className="font-medium">{t('settings.appSettings')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('settings.notifications')) && (
              <button
                onClick={() => setActiveSubmenu("notifications")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-purple-500/20 p-2 rounded-lg text-purple-400">
                    <Bell size={20} />
                  </div>
                  <span className="font-medium">{t('settings.notifications')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('startScreen.tabTitle')) && (
              <button
                onClick={() => setActiveSubmenu("startScreen")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-400">
                    <LayoutDashboard size={20} />
                  </div>
                  <span className="font-medium">{t('startScreen.tabTitle')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {/* Modul-Platzhalter: pro Kachel ein Eintrag, Reihenfolge wie Dashboard. Inhalt der Sub-Seiten wird nach und nach gefuellt. */}
              {rowVisible(t('dashboard.menschen')) && (
              <button
                onClick={() => openModuleSettings("menschen")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-pink-500/20 p-2 rounded-lg text-pink-400">
                    <Users size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.menschen')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.calendar')) && (
              <button
                onClick={() => openModuleSettings("calendar")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-purple-500/20 p-2 rounded-lg text-purple-400">
                    <Calendar size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.calendar')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.spacesLabel')) && (
              <button
                onClick={() => openModuleSettings("spaces")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-orange-500/20 p-2 rounded-lg text-orange-400">
                    <LayoutGrid size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.spacesLabel')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.world')) && (
              <button
                onClick={() => openModuleSettings("world")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400">
                    <Globe size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.world')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.discover')) && (
              <button
                onClick={() => openModuleSettings("discover")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-500/20 p-2 rounded-lg text-indigo-400">
                    <HeartHandshake size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.discover')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.pay')) && (
              <button
                onClick={() => openModuleSettings("money")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-green-500/20 p-2 rounded-lg text-green-400">
                    <Euro size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.pay')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('dashboard.cloud')) && (
              <button
                onClick={() => openModuleSettings("cloud")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-teal-500/20 p-2 rounded-lg text-teal-400">
                    <FileText size={20} />
                  </div>
                  <span className="font-medium">{t('dashboard.cloud')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 4: Familie */}
          {rowVisible(t('settings.familyChildren')) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupFamily')}</h3>
            <SettingsCard padding="none">
              <button
                onClick={() => setActiveSubmenu("family")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-pink-500/20 p-2 rounded-lg text-pink-400">
                    <Baby size={20} />
                  </div>
                  <span className="font-medium">{t('settings.familyChildren')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
            </SettingsCard>
          </div>
          )}

          {/* Gefahrenzone ist nach „Datenschutz & Sicherheit" gewandert (1352). */}

          {!q && (
          <p className="text-center text-xs text-gray-600 mt-4">Version: {__GIT_HASH__} — {__BUILD_DATE__}</p>
          )}
        </div>
      </div>
    </div>
  );
}


// ── Profile-Chip im Settings-Header (1070 Sub c) ────────────────────────────
// Zeigt das aktive Profil als kleinen Chip; Klick führt in den Profile-Tab.
// Nur sichtbar wenn der Nutzer mehr als ein Profil hat — reduziert Lärm.
// ── 1176/1208: Aktive Sperren — Soft-Blocks + Haus-Permanent-Banns ──────────
//
// Lädt beim Öffnen der Settings die aktiven Sperren für den Account. Wenn
// nichts existiert, wird die Sektion gar nicht gerendert (kein „alles ok"-
// Banner; Standardfall ist Abwesenheit). Permanent-Banns kommen aus 1208 und
// sind über EUDI-Hash gespiegelt — d.h. ein abgespaltenes Zweit-Profil sieht
// hier ebenfalls den Bann der Haupt-ID.
const SPACES_STORAGE_KEY = 'aregoland_spaces';

function loadSpaceNamesFromStorage(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_STORAGE_KEY) ?? '[]');
    const map: Record<string, string> = {};
    if (Array.isArray(raw)) {
      for (const s of raw) {
        if (s && typeof s.id === 'string' && typeof s.name === 'string') {
          map[s.id] = s.name;
        }
      }
    }
    return map;
  } catch { return {}; }
}

function SoftBlocksSection({ t }: { t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [blocks, setBlocks] = useState<SoftBlock[]>([]);
  const [bans, setBans] = useState<SpaceBan[]>([]);
  const [loaded, setLoaded] = useState(false);
  const aregolandId = useMemo(() => loadIdentity()?.aregolandId ?? '', []);
  const spaceNames = useMemo(() => loadSpaceNamesFromStorage(), []);

  useEffect(() => {
    if (!aregolandId) { setLoaded(true); return; }
    let cancelled = false;
    Promise.all([
      listSoftBlocks(aregolandId),
      listSpaceBansForUser(aregolandId),
    ]).then(([softRes, banList]) => {
      if (cancelled) return;
      setBlocks(softRes.blocks);
      setBans(banList);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [aregolandId]);

  if (!loaded || (blocks.length === 0 && bans.length === 0)) return null;

  return (
    <div>
      <h3 className="text-xs font-bold text-red-300 uppercase tracking-wider px-2 mb-2">{t('settings.softBlocksTitle')}</h3>
      <div className="bg-red-500/10 border border-red-500/30 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-red-500/20">
          <p className="text-[11px] text-gray-300 leading-relaxed">{t('settings.softBlocksHint')}</p>
        </div>
        {bans.map(b => (
          <div key={b.id} className="px-4 py-3 border-b border-red-500/10 last:border-0 space-y-1">
            <div className="flex items-center gap-2">
              <Ban size={14} className="text-red-200 shrink-0" />
              <span className="text-sm font-semibold text-white">
                {t('settings.spaceBanLabel', { space: spaceNames[b.space_id] ?? b.space_id })}
              </span>
            </div>
            <div className="text-[11px] text-gray-400">{t('settings.spaceBanSetAt', { date: formatBlockExpiry(b.set_at) })}</div>
            <div className="text-[11px] text-gray-300">{t('settings.spaceBanHint')}</div>
          </div>
        ))}
        {blocks.map(b => (
          <div key={b.id} className="px-4 py-3 border-b border-red-500/10 last:border-0 space-y-1">
            <div className="flex items-center gap-2">
              <Lock size={14} className="text-red-300 shrink-0" />
              <span className="text-sm font-semibold text-white">{t(`settings.softBlockScope_${b.scope}`)}</span>
            </div>
            <div className="text-[11px] text-gray-400">{t('settings.softBlockExpiresAt', { date: formatBlockExpiry(b.expires_at) })}</div>
            {b.reason && (
              <div className="text-[11px] text-gray-300 bg-gray-900/40 rounded-md px-2 py-1 mt-1">
                <span className="text-gray-500">{t('settings.softBlockReason')}: </span>
                {b.reason}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ProfileChip({ onClick }: { onClick: () => void }) {
  const profiles = listProfiles();
  if (profiles.length < 2) return null;
  const activeId = getActiveProfileId();
  const active = profiles.find(p => p.id === activeId);
  if (!active) return null;
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-500/15 border border-purple-500/30 text-purple-200 hover:bg-purple-500/25 rounded-full text-xs font-medium transition-colors"
      title="Profil wechseln"
    >
      <Users size={12} />
      <span className="max-w-[120px] truncate">{active.name}</span>
    </button>
  );
}

