import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from 'react-i18next';
import { Bell, Shield, Smartphone, Baby, Lock, X, Users, Calendar, LayoutGrid, LayoutDashboard, Globe, HeartHandshake, Euro, Ban, Search, FileText, HardDrive } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import ListRow from "./ListRow";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { listProfiles, getActiveProfileId } from "@/app/lib/profiles";
import { loadFsk } from "@/app/auth/fsk";
import { listSoftBlocks, formatBlockExpiry, type SoftBlock } from "@/app/lib/soft-blocks";
import { listSpaceBansForUser, type SpaceBan } from "@/app/lib/space-bans";
import { moduleColor } from "@/app/lib/module-colors";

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
import BackupTab from "./settings/BackupTab";
import HausSettingsTab from "./settings/HausSettingsTab";
import WorldSettingsTab from "./settings/WorldSettingsTab";
import MenschenSettingsTab from "./settings/MenschenSettingsTab";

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
  const [activeSubmenu, setActiveSubmenu] = useState<"main" | "app" | "privacy" | "appLock" | "family" | "notifications" | "fsk" | "devices" | "profiles" | "module" | "startScreen" | "backup">("main");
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
  if (activeSubmenu === "backup") return <BackupTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "fsk") return <FskTab onBack={exitFsk} t={t} onFskUpdated={onFskUpdated} {...subHeaderProps} />;
  if (activeSubmenu === "family") return <FamilyTab onBack={goMain} t={t} onFskUpdated={onFskUpdated} {...subHeaderProps} />;
  if (activeSubmenu === "devices") return <DevicesTab onBack={goMain} onNavigateFsk={() => setActiveSubmenu("fsk")} {...subHeaderProps} />;
  if (activeSubmenu === "profiles") return <ProfilesTab onBack={goMain} onNavigateFsk={() => setActiveSubmenu("fsk")} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "menschen") return <MenschenSettingsTab onBack={goMain} t={t} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "calendar") return <CalendarSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "cloud") return <CloudSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "spaces") return <HausSettingsTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "module" && moduleSubmenuId === "world") return <WorldSettingsTab onBack={goMain} {...subHeaderProps} />;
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
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('settings.searchPlaceholder')}
              aria-label={t('settings.searchPlaceholder')}
              className="w-full bg-gray-800/80 border border-gray-700 rounded-xl ps-9 pe-9 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500 transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                aria-label={t('common.clear') || 'Leeren'}
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-white hover:bg-white/10 rounded-full transition-colors"
              >
                <X size={14} aria-hidden="true" />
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
                <ListRow
                  onClick={() => setActiveSubmenu("fsk")}
                  icon={<div className={`${loadFsk()?.verified ? moduleColor('money').bgSoft : moduleColor('community').bgSoft} p-2 rounded-lg ${loadFsk()?.verified ? moduleColor('money').text : moduleColor('community').text}`}><Shield size={20} aria-hidden="true" /></div>}
                  label={t('settings.fskSection')}
                  sublabel={!loadFsk()?.verified ? <span className="text-orange-400">{t('settings.fskNotVerified')}</span> : null}
                />
              )}

              {rowVisible('Geräte') && (
                <ListRow
                  onClick={() => setActiveSubmenu("devices")}
                  icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Smartphone size={20} aria-hidden="true" /></div>}
                  label="Geräte"
                />
              )}

              {rowVisible('Profile') && (
                <ListRow
                  onClick={() => setActiveSubmenu("profiles")}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Users size={20} aria-hidden="true" /></div>}
                  label="Profile"
                />
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 2: Privatsphaere & Sicherheit
              Backup & Wiederherstellung (Aufgabe 17) liegt hier neben Privacy
              und App-Sperre. Gefahrenzone lebt in Datenschutz. */}
          {groupVisible([t('settings.privacy'), 'App-Sperre', t('settings.backup')]) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupPrivacy')}</h3>
            <SettingsCard padding="none">
              {rowVisible(t('settings.privacy')) && (
                <ListRow
                  onClick={() => setActiveSubmenu("privacy")}
                  icon={<div className={`${moduleColor('money').bgSoft} p-2 rounded-lg ${moduleColor('money').text}`}><Shield size={20} aria-hidden="true" /></div>}
                  label={t('settings.privacy')}
                />
              )}

              {rowVisible('App-Sperre') && (
                <ListRow
                  onClick={() => setActiveSubmenu("appLock")}
                  ariaLabel="App-Sperre öffnen"
                  icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Lock size={20} aria-hidden="true" /></div>}
                  label="App-Sperre"
                />
              )}

              {rowVisible(t('settings.backup')) && (
                <ListRow
                  onClick={() => setActiveSubmenu("backup")}
                  ariaLabel={t('settings.backup')}
                  icon={<div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-400"><HardDrive size={20} aria-hidden="true" /></div>}
                  label={t('settings.backup')}
                />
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
                <ListRow
                  onClick={() => setActiveSubmenu("app")}
                  icon={<div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Smartphone size={20} aria-hidden="true" /></div>}
                  label={t('settings.appSettings')}
                />
              )}

              {rowVisible(t('settings.notifications')) && (
                <ListRow
                  onClick={() => setActiveSubmenu("notifications")}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Bell size={20} aria-hidden="true" /></div>}
                  label={t('settings.notifications')}
                />
              )}

              {rowVisible(t('startScreen.tabTitle')) && (
                <ListRow
                  onClick={() => setActiveSubmenu("startScreen")}
                  icon={<div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-400"><LayoutDashboard size={20} aria-hidden="true" /></div>}
                  label={t('startScreen.tabTitle')}
                />
              )}

              {/* Modul-Platzhalter: pro Kachel ein Eintrag, Reihenfolge wie Dashboard. */}
              {rowVisible(t('dashboard.menschen')) && (
                <ListRow
                  onClick={() => openModuleSettings("menschen")}
                  icon={<div className={`${moduleColor('menschen').bgSoft} p-2 rounded-lg ${moduleColor('menschen').text}`}><Users size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.menschen')}
                />
              )}

              {rowVisible(t('dashboard.calendar')) && (
                <ListRow
                  onClick={() => openModuleSettings("calendar")}
                  icon={<div className={`${moduleColor('calendar').bgSoft} p-2 rounded-lg ${moduleColor('calendar').text}`}><Calendar size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.calendar')}
                />
              )}

              {rowVisible(t('dashboard.spacesLabel')) && (
                <ListRow
                  onClick={() => openModuleSettings("spaces")}
                  icon={<div className={`${moduleColor('community').bgSoft} p-2 rounded-lg ${moduleColor('community').text}`}><LayoutGrid size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.spacesLabel')}
                />
              )}

              {rowVisible(t('dashboard.world')) && (
                <ListRow
                  onClick={() => openModuleSettings("world")}
                  icon={<div className={`${moduleColor('world').bgSoft} p-2 rounded-lg ${moduleColor('world').text}`}><Globe size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.world')}
                />
              )}

              {rowVisible(t('dashboard.discover')) && (
                <ListRow
                  onClick={() => openModuleSettings("discover")}
                  icon={<div className={`${moduleColor('discover').bgSoft} p-2 rounded-lg ${moduleColor('discover').text}`}><HeartHandshake size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.discover')}
                />
              )}

              {rowVisible(t('dashboard.pay')) && (
                <ListRow
                  onClick={() => openModuleSettings("money")}
                  icon={<div className={`${moduleColor('money').bgSoft} p-2 rounded-lg ${moduleColor('money').text}`}><Euro size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.pay')}
                />
              )}

              {rowVisible(t('dashboard.cloud')) && (
                <ListRow
                  onClick={() => openModuleSettings("cloud")}
                  icon={<div className={`${moduleColor('cloud').bgSoft} p-2 rounded-lg ${moduleColor('cloud').text}`}><FileText size={20} aria-hidden="true" /></div>}
                  label={t('dashboard.cloud')}
                />
              )}
            </SettingsCard>
          </div>
          )}

          {/* Gruppe 4: Familie */}
          {rowVisible(t('settings.familyChildren')) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupFamily')}</h3>
            <SettingsCard padding="none">
              <ListRow
                onClick={() => setActiveSubmenu("family")}
                icon={<div className={`${moduleColor('menschen').bgSoft} p-2 rounded-lg ${moduleColor('menschen').text}`}><Baby size={20} aria-hidden="true" /></div>}
                label={t('settings.familyChildren')}
              />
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
  const identity = useMemo(() => loadIdentity(), []);
  const aregolandId = identity?.aregolandId ?? '';
  const spaceNames = useMemo(() => loadSpaceNamesFromStorage(), []);

  useEffect(() => {
    if (!aregolandId || !identity) { setLoaded(true); return; }
    let cancelled = false;
    // Eigene Sperren lesen — der Server gibt die vollen Datensätze nur an den
    // Betroffenen selbst heraus (240b/B2), darum signierte Abfrage.
    const softBlockAuth = { callerId: aregolandId, signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    const reload = () => {
      Promise.all([
        listSoftBlocks(aregolandId, softBlockAuth),
        listSpaceBansForUser(aregolandId, softBlockAuth),
      ]).then(([softRes, banList]) => {
        if (cancelled) return;
        setBlocks(softRes.blocks);
        setBans(banList);
        setLoaded(true);
      });
    };
    reload();
    // 1208 (Audit 6.71): Setzt/widerruft ein Admin einen Permanent-Bann,
    // schickt der Server einen Live-Push, den der Inbox-Listener als
    // CustomEvent weiterreicht — Liste sofort neu laden statt erst beim
    // erneuten Öffnen der Einstellungen.
    const onBanChanged = () => reload();
    window.addEventListener('aregoland-space-ban-changed', onBanChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('aregoland-space-ban-changed', onBanChanged);
    };
  }, [aregolandId, identity]);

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
      <Users size={12} aria-hidden="true" />
      <span className="max-w-[120px] truncate">{active.name}</span>
    </button>
  );
}

