import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from 'react-i18next';
import { Bell, Shield, ChevronRight, Smartphone, Trash2, Baby, Lock, X, HardDrive, Download, Upload, Check, Loader2, RefreshCw, AlertTriangle, FileText, Users, Calendar, LayoutGrid, LayoutDashboard, Globe, HeartHandshake, Euro, Info, Ban, Search } from "lucide-react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import AppHeader from "./AppHeader";
import { loadIdentity } from "@/app/auth/identity";
import { listProfiles, getActiveProfileId } from "@/app/lib/profiles";
import { deleteAccountOnServer, wipeLocalAccount, wipeLocalCacheKeepIdentity } from "@/app/auth/account-deletion";
import { loadFsk } from "@/app/auth/fsk";
import { downloadGdprExport, readGdprFile, importGdprExport } from "@/app/lib/gdpr-export";
import { getBackupPreview, getBackupScenario, createEncryptedBackup, downloadBackup, readBackupFile, decryptBackup, restoreBackup, getChatBackupOptIn, setChatBackupOptIn, type BackupFileInfo } from "@/app/lib/backup";
import { listSoftBlocks, formatBlockExpiry, type SoftBlock } from "@/app/lib/soft-blocks";
import { listSpaceBansForUser, type SpaceBan } from "@/app/lib/space-bans";

import AppSettingsTab from "./settings/AppSettingsTab";
import AppLockTab from "./settings/AppLockTab";
import NotificationsTab from "./settings/NotificationsTab";
import StartScreenSettingsTab from "./settings/StartScreenSettingsTab";
import PrivacyTab from "./settings/PrivacyTab";
import FskTab from "./settings/FskTab";
import StorageTab from "./settings/StorageTab";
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
  onOpenBedienung?: (file: string) => void;
  onFskUpdated?: () => void;
  onExitFskDeepLink?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenHelp?: () => void;
}

export default function SettingsScreen({ onBack, onResetAccount, onOpenBedienung, onFskUpdated, onExitFskDeepLink, onOpenProfile, onOpenQRCode, onOpenHelp }: SettingsScreenProps) {
  const [activeSubmenu, setActiveSubmenu] = useState<"main" | "app" | "privacy" | "appLock" | "storage" | "family" | "notifications" | "fsk" | "backup" | "devices" | "profiles" | "module" | "startScreen">("main");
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
  if (activeSubmenu === "privacy") return <PrivacyTab onBack={goMain} t={t} {...subHeaderProps} />;
  if (activeSubmenu === "appLock") return <AppLockTab onBack={goMain} {...subHeaderProps} />;
  if (activeSubmenu === "backup") return <BackupSubmenu onBack={goMain} t={t} {...subHeaderProps} />;
  if (activeSubmenu === "fsk") return <FskTab onBack={exitFsk} t={t} onFskUpdated={onFskUpdated} {...subHeaderProps} />;
  if (activeSubmenu === "storage") return <StorageTab onBack={goMain} t={t} {...subHeaderProps} />;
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
            <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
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
            </div>
          </div>
          )}

          {/* Gruppe 2: Privatsphaere & Sicherheit */}
          {groupVisible([t('settings.privacy'), 'App-Sperre', t('settings.backup'), t('settings.storageSection')]) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupPrivacy')}</h3>
            <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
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

              {rowVisible(t('settings.backup')) && (
              <button
                onClick={() => setActiveSubmenu("backup")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-400">
                    <HardDrive size={20} />
                  </div>
                  <span className="font-medium">{t('settings.backup')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}

              {rowVisible(t('settings.storageSection')) && (
              <button
                onClick={() => setActiveSubmenu("storage")}
                className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="bg-cyan-500/20 p-2 rounded-lg text-cyan-400">
                    <HardDrive size={20} />
                  </div>
                  <span className="font-medium">{t('settings.storageSection')}</span>
                </div>
                <ChevronRight size={20} className="text-gray-500" />
              </button>
              )}
            </div>
          </div>
          )}

          {/* Gruppe 3: App */}
          {groupVisible([t('settings.appSettings'), t('settings.notifications'), t('startScreen.tabTitle'), t('dashboard.menschen'), t('dashboard.calendar'), t('dashboard.spacesLabel'), t('dashboard.world'), t('dashboard.discover'), t('dashboard.pay'), t('dashboard.cloud')]) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupApp')}</h3>
            <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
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
            </div>
          </div>
          )}

          {/* Gruppe 4: Familie */}
          {rowVisible(t('settings.familyChildren')) && (
          <div>
            <h3 className="text-xs font-bold text-gray-500 uppercase tracking-wider px-2 mb-2">{t('settings.groupFamily')}</h3>
            <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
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
            </div>
          </div>
          )}

          {/* Gefahrenzone */}
          {!q && (
          <div>
            <h3 className="text-xs font-bold text-red-500/70 uppercase tracking-wider px-2 mb-2">{t('settings.groupDangerZone')}</h3>
            <DangerZoneResetAccount onResetAccount={onResetAccount} />
            <div className="h-2" />
            <DangerZoneLocalDelete />
            {onOpenBedienung && (
              <button
                onClick={() => onOpenBedienung('2 Mein Konto.md')}
                className="w-full mt-3 flex items-center justify-center gap-2 px-3 py-2.5 text-sm text-gray-400 hover:text-emerald-300 hover:bg-emerald-500/5 rounded-xl transition-colors"
              >
                <Info size={14} />
                <span>{t('settings.dangerZoneMoreInfo')}</span>
              </button>
            )}
          </div>
          )}

          {!q && (
          <p className="text-center text-xs text-gray-600 mt-4">Version: {__GIT_HASH__} — {__BUILD_DATE__}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Backup Submenu ────────────────────────────────────────────────────────────

function BackupSubmenu({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: { onBack: () => void; t: (key: string, opts?: Record<string, unknown>) => string; onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void }) {
  const [mode, setMode] = useState<'menu' | 'export' | 'import' | 'gdpr-import'>('menu');
  const [includeChats, setIncludeChats] = useState(() => getChatBackupOptIn());
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);
  const [importFile, setImportFile] = useState<BackupFileInfo | null>(null);
  const [importKey, setImportKey] = useState('');
  const [importAregolandId, setImportAregolandId] = useState('');
  const [importError, setImportError] = useState('');
  const [decrypting, setDecrypting] = useState(false);
  const [importSuccess, setImportSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => getBackupPreview(), []);
  const scenario = useMemo(() => getBackupScenario(), []);
  const aregolandId = useMemo(() => loadIdentity()?.aregolandId ?? '', []);

  const handleCreate = async () => {
    setPasswordError('');
    if (password.length < 6) { setPasswordError(t('settings.backupPasswordTooShort')); return; }
    if (password !== passwordConfirm) { setPasswordError(t('settings.backupPasswordMismatch')); return; }
    if (!aregolandId) { setPasswordError(t('settings.backupCreateFailed')); return; }
    setCreating(true);
    try {
      const data = await createEncryptedBackup(password, includeChats, 'password');
      downloadBackup(data, aregolandId);
      setCreated(true);
    } catch {
      setPasswordError(t('settings.backupCreateFailed'));
    } finally {
      setCreating(false);
    }
  };

  const handleChatOptInToggle = () => {
    const next = !includeChats;
    setIncludeChats(next);
    setChatBackupOptIn(next);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const info = readBackupFile(buffer);
      if (!info.valid) {
        setImportError(t('settings.backupImportInvalidFile'));
      } else {
        setImportFile(info);
        setImportError('');
      }
    } catch {
      setImportError(t('settings.backupImportInvalidFile'));
    }
    e.target.value = '';
  };

  const handleDecrypt = async () => {
    if (!importFile || !importKey.trim() || !importAregolandId.trim()) return;
    setDecrypting(true);
    setImportError('');
    try {
      const data = await decryptBackup(importFile, importKey.trim(), importAregolandId.trim());
      if (!data) {
        setImportError(t('settings.backupImportFailed'));
        return;
      }
      const { restored } = restoreBackup(data);
      setImportSuccess(true);
      setTimeout(() => window.location.reload(), 2000);
    } catch {
      setImportError(t('settings.backupImportFailed'));
    } finally {
      setDecrypting(false);
    }
  };

  // ── Export-Ansicht ──
  if (mode === 'export') {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <AppHeader
          title={t('settings.backupExport')}
          onBack={() => { setMode('menu'); setCreated(false); }}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-6 max-w-lg mx-auto">
          {/* Vorschau */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backupPreview')}</h3>
            <p className="text-xs text-gray-400 px-2">{t('settings.backupPreviewDesc')}</p>
            <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden divide-y divide-gray-700/50">
              {preview.categories.filter(c => c.key !== 'chats').map(cat => (
                <div key={cat.key} className="flex items-center justify-between p-3">
                  <span className="text-sm text-gray-300">{t(`settings.backupCat_${cat.key}`)}</span>
                  <span className="text-xs text-gray-500">{cat.count} {t('settings.backupItems')}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Chat Opt-in (ARE-308) */}
          {preview.categories.some(c => c.key === 'chats') && (
            <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                    <Download size={16} />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{t('settings.backupChatOptIn')}</p>
                    <p className="text-xs text-gray-500">{t('settings.backupChatOptInDesc')}</p>
                  </div>
                </div>
                <button
                  onClick={handleChatOptInToggle}
                  className={`relative w-12 h-6 rounded-full transition-colors ${includeChats ? 'bg-blue-600' : 'bg-gray-600'}`}
                >
                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${includeChats ? 'translate-x-6' : 'translate-x-0.5'}`} />
                </button>
              </div>
              {includeChats && (
                <p className="text-xs text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle size={12} />
                  {t('settings.backupChatOptInWarning')}
                </p>
              )}
            </div>
          )}

          {/* Verschluesselung */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.backupEncryption')}</h3>
            <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-3">
              <p className="text-xs text-gray-400">{t('settings.backupEncryptionDesc')}</p>
              <p className="text-xs text-gray-500 bg-gray-700/30 rounded-lg px-3 py-2 font-mono">
                {t('settings.backupScenario')}: {scenario}
              </p>
              <div className="space-y-2">
                <input
                  type="password"
                  value={password}
                  onChange={e => { setPassword(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordPlaceholder')}
                  className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={passwordConfirm}
                  onChange={e => { setPasswordConfirm(e.target.value); setPasswordError(''); }}
                  placeholder={t('settings.backupPasswordConfirm')}
                  className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              {passwordError && <p className="text-xs text-red-400">{passwordError}</p>}
            </div>
          </div>

          {/* Erstellen */}
          {created ? (
            <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 text-center space-y-2">
              <Check size={24} className="text-green-400 mx-auto" />
              <p className="text-sm font-medium text-green-300">{t('settings.backupCreated')}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                onClick={handleCreate}
                disabled={creating || !password}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white font-medium py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                {creating ? (
                  <><Loader2 size={18} className="animate-spin" /> {t('settings.backupCreating')}</>
                ) : (
                  <><Download size={18} /> {t('settings.backupCreateBtn')}</>
                )}
              </button>

            </div>
          )}
          </div>
        </div>
      </div>
    );
  }

  // ── Import-Ansicht ──
  if (mode === 'import') {
    return (
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
        <AppHeader
          title={t('settings.backupImportTitle')}
          onBack={() => { setMode('menu'); setImportFile(null); setImportError(''); setImportSuccess(false); }}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-6 max-w-lg mx-auto">
          <p className="text-sm text-gray-400">{t('settings.backupImportDesc')}</p>

          {importSuccess ? (
            <div className="bg-green-500/10 border border-green-500/30 rounded-2xl p-4 text-center space-y-2">
              <Check size={24} className="text-green-400 mx-auto" />
              <p className="text-sm font-medium text-green-300">{t('settings.backupImportSuccess')}</p>
              <p className="text-xs text-green-400/70">{t('settings.backupImportReloadNeeded')}</p>
            </div>
          ) : (
            <>
              <input ref={fileInputRef} type="file" accept=".aregoland" onChange={handleFileSelect} className="hidden" />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full bg-gray-800/50 border-2 border-dashed border-gray-600 hover:border-blue-500 rounded-2xl p-6 text-center transition-colors"
              >
                <Download size={24} className="text-gray-400 mx-auto mb-2 rotate-180" />
                <span className="text-sm text-gray-400">{t('settings.backupImportSelectFile')}</span>
              </button>

              {importFile && (
                <div className="space-y-3">
                  <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 p-4 space-y-1">
                    <div className="flex items-center gap-2">
                      <Lock size={16} className="text-gray-400" />
                      <span className="text-sm font-medium">
                        {importFile.encryptionMethod === 'eudi' ? t('settings.backupEncryptionEudi') : t('settings.backupEncryptionPassword')}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-gray-400">{t('settings.backupImportEnterAregolandId')}</label>
                    <input
                      type="text"
                      value={importAregolandId}
                      onChange={e => setImportAregolandId(e.target.value)}
                      placeholder="AC-XXXX-XXXXXXXX"
                      className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm font-mono placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs text-gray-400">
                      {importFile.encryptionMethod === 'eudi' ? t('settings.backupImportEnterEudi') : t('settings.backupImportEnterPassword')}
                    </label>
                    <input
                      type={importFile.encryptionMethod === 'eudi' ? 'text' : 'password'}
                      value={importKey}
                      onChange={e => { setImportKey(e.target.value); setImportError(''); }}
                      className="w-full bg-gray-700/50 border border-gray-600 rounded-xl px-4 py-2.5 text-sm placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3">
                    <p className="text-xs text-amber-400">{t('settings.backupImportRestoreWarning')}</p>
                  </div>

                  {importError && <p className="text-xs text-red-400 text-center">{importError}</p>}

                  <button
                    onClick={handleDecrypt}
                    disabled={decrypting || !importKey.trim() || !importAregolandId.trim()}
                    className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-gray-700 disabled:text-gray-500 text-white font-medium py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    {decrypting ? (
                      <><span className="animate-spin">&#9696;</span> {t('settings.backupImportDecrypting')}</>
                    ) : (
                      <><Lock size={18} /> {t('settings.backupImportDecrypt')}</>
                    )}
                  </button>
                </div>
              )}
            </>
          )}
          </div>
        </div>
      </div>
    );
  }

  // ── GDPR-Import-Ansicht (ARE-308) ──
  if (mode === 'gdpr-import') {
    return <GdprImportView onBack={() => setMode('menu')} t={t} onOpenProfile={onOpenProfile} onOpenQRCode={onOpenQRCode} onOpenSettings={onOpenSettings} onOpenHelp={onOpenHelp} onOpenSearch={onOpenSearch} />;
  }

  // ── Menu-Ansicht ──
  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t('settings.backup')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">
        <p className="text-sm text-gray-400">{t('settings.backupDesc')}</p>

        <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden divide-y divide-gray-700/50">
          <button
            onClick={() => setMode('export')}
            className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors"
          >
            <div className="flex items-center gap-3">
              <Download size={18} className="text-blue-400" />
              <div className="text-left">
                <span className="text-sm font-medium block">{t('settings.backupExport')}</span>
                <span className="text-xs text-gray-500">{t('settings.backupExportDesc')}</span>
              </div>
            </div>
            <ChevronRight size={18} className="text-gray-500" />
          </button>

          <button
            onClick={() => setMode('import')}
            className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors"
          >
            <div className="flex items-center gap-3">
              <Upload size={18} className="text-green-400" />
              <div className="text-left">
                <span className="text-sm font-medium block">{t('settings.backupImportTitle')}</span>
                <span className="text-xs text-gray-500">{t('settings.backupImportDesc')}</span>
              </div>
            </div>
            <ChevronRight size={18} className="text-gray-500" />
          </button>

          {/* DSGVO Re-Import (ARE-308) */}
          <button
            onClick={() => setMode('gdpr-import')}
            className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors"
          >
            <div className="flex items-center gap-3">
              <RefreshCw size={18} className="text-purple-400" />
              <div className="text-left">
                <span className="text-sm font-medium block">{t('settings.gdprReImport')}</span>
                <span className="text-xs text-gray-500">{t('settings.gdprReImportDesc')}</span>
              </div>
            </div>
            <ChevronRight size={18} className="text-gray-500" />
          </button>
        </div>

        {/* DSGVO Export */}
        <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden">
          <button
            onClick={() => { downloadGdprExport(); }}
            className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors"
          >
            <div className="flex items-center gap-3">
              <FileText size={18} className="text-blue-400" />
              <div className="text-left">
                <span className="text-sm font-medium block">{t('settings.gdprExportBtn')}</span>
                <span className="text-xs text-gray-500">{t('settings.gdprExportDesc')}</span>
              </div>
            </div>
            <ChevronRight size={18} className="text-gray-500" />
          </button>
        </div>

        </div>
      </div>
    </div>
  );
}

// ── GDPR Import View ─────────────────────────────────────────────────────────

function GdprImportView({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: { onBack: () => void; t: (key: string, opts?: Record<string, unknown>) => string; onOpenProfile: () => void; onOpenQRCode: () => void; onOpenSettings: () => void; onOpenHelp?: () => void; onOpenSearch: () => void }) {
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ success: boolean; restored: string[] } | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setError('');
    setImportResult(null);
    try {
      const text = await file.text();
      const data = readGdprFile(text);
      if (!data) {
        setError(t('settings.gdprImportError'));
      } else {
        const result = importGdprExport(data);
        setImportResult({ success: result.restoredCategories.length > 0, restored: result.restoredCategories });
      }
    } catch {
      setError(t('settings.gdprImportError'));
    } finally {
      setImporting(false);
    }
    e.target.value = '';
  };

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t('settings.gdprReImport')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">
        <p className="text-sm text-gray-400">{t('settings.gdprReImportDesc')}</p>

        {importResult ? (
          <div className={`${importResult.success ? 'bg-green-500/10 border-green-500/30' : 'bg-red-500/10 border-red-500/30'} border rounded-2xl p-4 space-y-2`}>
            <div className="flex items-center gap-2">
              {importResult.success ? <Check size={18} className="text-green-400" /> : <X size={18} className="text-red-400" />}
              <span className="text-sm font-medium">{importResult.success ? t('settings.gdprImportSuccess') : t('settings.gdprImportError')}</span>
            </div>
            {importResult.restored.length > 0 && (
              <ul className="text-xs text-gray-400 space-y-1 pl-6">
                {importResult.restored.map(key => <li key={key}>{key}</li>)}
              </ul>
            )}
            <button onClick={onBack} className="w-full mt-2 bg-gray-800 hover:bg-gray-700 text-white font-medium py-2 px-4 rounded-xl transition-colors text-sm">
              {t('common.back')}
            </button>
          </div>
        ) : (
          <>
            <input ref={fileInputRef} type="file" accept=".json" onChange={handleFile} className="hidden" />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="w-full bg-gray-800/50 border-2 border-dashed border-gray-600 hover:border-purple-500 rounded-2xl p-6 text-center transition-colors"
            >
              {importing ? (
                <Loader2 size={24} className="text-purple-400 mx-auto mb-2 animate-spin" />
              ) : (
                <FileText size={24} className="text-gray-400 mx-auto mb-2" />
              )}
              <span className="text-sm text-gray-400">{t('settings.gdprImportSelectFile')}</span>
            </button>
          </>
        )}

        {error && <p className="text-xs text-red-400 text-center">{error}</p>}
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

// ── Konto-Reset (Gefahrenzone) — Aufgabe 1137a ────────────────────────────────
// Zweistufige Bestätigung mit Server-Cleanup zwischen Schritt 2 und lokalem
// Wipe. Identifier-Vergessen passiert server-seitig; danach räumt App.tsx via
// onResetAccount-Callback localStorage, IndexedDB und Caches.
function DangerZoneResetAccount({ onResetAccount }: { onResetAccount?: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'idle' | 'confirm1' | 'confirm2' | 'deleting' | 'failed'>('idle');
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Aras 2026-05-14: Konto-Reset nur online erlaubt — sonst lokale Daten weg,
  // Server-Cleanup pendelt in der Browser-Send-Queue und wird vielleicht nie
  // zugestellt. Live an navigator.onLine + den online/offline-Events hängen.
  const [online, setOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const set = () => setOnline(navigator.onLine);
    window.addEventListener('online', set);
    window.addEventListener('offline', set);
    return () => {
      window.removeEventListener('online', set);
      window.removeEventListener('offline', set);
    };
  }, []);

  const open = step !== 'idle';
  const setOpen = (next: boolean) => { if (!next) { setStep('idle'); setErrorMsg(''); } };

  const handleFinalConfirm = async () => {
    setStep('deleting');
    setErrorMsg('');
    const result = await deleteAccountOnServer();
    if (!result.ok) {
      setErrorMsg(result.error);
      setStep('failed');
      return;
    }
    // Server hat alle Aregoland-IDs unter dem EUDI-Hash gelöscht. Jetzt lokal alles
    // wegräumen (Multi-Profil-Namespaces, IndexedDB, SW-Caches) und Welcome-Flow starten.
    await wipeLocalAccount();
    onResetAccount?.();
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger asChild>
        <button
          onClick={() => setStep('confirm1')}
          disabled={!online}
          title={!online ? t('settings.resetOfflineHint') : undefined}
          className="w-full flex items-center justify-center gap-2 p-4 text-red-600 font-medium hover:bg-red-500/10 rounded-2xl transition-colors border border-red-900/40 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
        >
          <Trash2 size={18} />
          {t('settings.resetAccount')}
        </button>
      </AlertDialog.Trigger>
      {!online && (
        <p className="text-xs text-gray-500 text-center mt-2 px-4">
          {t('settings.resetOfflineHint')}
        </p>
      )}

      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95">
          <div className="flex justify-center mb-4">
            <div className="bg-red-500/15 p-4 rounded-2xl">
              <Trash2 size={32} className="text-red-500" />
            </div>
          </div>
          {step === 'confirm1' && (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.resetConfirmTitle')}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                {t('settings.resetConfirmDesc')}
              </AlertDialog.Description>
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => setStep('confirm2')}
                  className="w-full bg-red-600 hover:bg-red-500 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
                >
                  {t('settings.resetConfirmBtn')}
                </button>
                <AlertDialog.Cancel asChild>
                  <button className="w-full bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700">
                    {t('common.cancel')}
                  </button>
                </AlertDialog.Cancel>
              </div>
            </>
          )}
          {step === 'confirm2' && (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.resetConfirmFinalTitle')}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                {t('settings.resetConfirmFinalDesc')}
              </AlertDialog.Description>
              <div className="flex flex-col gap-2">
                <button
                  onClick={handleFinalConfirm}
                  className="w-full bg-red-600 hover:bg-red-500 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
                >
                  {t('settings.resetConfirmFinalBtn')}
                </button>
                <AlertDialog.Cancel asChild>
                  <button className="w-full bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700">
                    {t('common.cancel')}
                  </button>
                </AlertDialog.Cancel>
              </div>
            </>
          )}
          {step === 'deleting' && (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.resetDeleting')}
              </AlertDialog.Title>
              <div className="flex justify-center py-4">
                <Loader2 size={32} className="text-red-500 animate-spin" />
              </div>
            </>
          )}
          {step === 'failed' && (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.resetConfirmFinalTitle')}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-sm text-red-300 text-center leading-relaxed mb-2">
                {t('settings.resetFailed')}
              </AlertDialog.Description>
              {errorMsg && (
                <p className="text-xs text-gray-500 text-center mb-4 font-mono break-all">{errorMsg}</p>
              )}
              <div className="flex flex-col gap-2">
                <button
                  onClick={handleFinalConfirm}
                  className="w-full bg-red-600 hover:bg-red-500 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
                >
                  {t('common.retry') ?? 'Erneut versuchen'}
                </button>
                <AlertDialog.Cancel asChild>
                  <button className="w-full bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700">
                    {t('common.cancel')}
                  </button>
                </AlertDialog.Cancel>
              </div>
            </>
          )}
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

// ── Lokal löschen (Gefahrenzone) — Aufgabe 1137b ──────────────────────────────
// App-Cache + lokale Daten weg, Identität (Aregoland-ID, Schlüssel, EUDI-Hash)
// und Abo bleiben. Einstufige Bestätigung. Nach Wipe Reload — App.tsx erkennt
// den Pending-Recovery-Flag und zeigt den Wiederherstellen-Pfad im WelcomeScreen.
function DangerZoneLocalDelete() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    await wipeLocalCacheKeepIdentity();
    window.location.reload();
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <AlertDialog.Trigger asChild>
        <button
          onClick={() => setOpen(true)}
          className="w-full flex items-center justify-center gap-2 p-4 text-amber-500 font-medium hover:bg-amber-500/10 rounded-2xl transition-colors border border-amber-700/40"
        >
          <HardDrive size={18} />
          {t('settings.localDeleteAction')}
        </button>
      </AlertDialog.Trigger>
      <p className="text-xs text-gray-500 text-center mt-2 px-4">{t('settings.localDeleteHint')}</p>

      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[90vw] max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6 shadow-2xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95">
          <div className="flex justify-center mb-4">
            <div className="bg-amber-500/15 p-4 rounded-2xl">
              <HardDrive size={32} className="text-amber-500" />
            </div>
          </div>
          {!busy ? (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.localDeleteConfirmTitle')}
              </AlertDialog.Title>
              <AlertDialog.Description className="text-sm text-gray-400 text-center leading-relaxed mb-6">
                {t('settings.localDeleteConfirmDesc')}
              </AlertDialog.Description>
              <div className="flex flex-col gap-2">
                <button
                  onClick={handleConfirm}
                  className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
                >
                  {t('settings.localDeleteConfirmBtn')}
                </button>
                <AlertDialog.Cancel asChild>
                  <button className="w-full bg-gray-800 hover:bg-gray-700 text-white font-medium py-3 px-4 rounded-xl transition-colors border border-gray-700">
                    {t('common.cancel')}
                  </button>
                </AlertDialog.Cancel>
              </div>
            </>
          ) : (
            <>
              <AlertDialog.Title className="text-lg font-bold text-white text-center mb-2">
                {t('settings.localDeleteRunning')}
              </AlertDialog.Title>
              <div className="flex justify-center py-4">
                <Loader2 size={32} className="text-amber-500 animate-spin" />
              </div>
            </>
          )}
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
