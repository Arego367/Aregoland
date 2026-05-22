import { useState, useEffect, useRef, useCallback, type ComponentType } from "react";
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Moon, Sun, ChevronDown, Check, Eye, EyeOff, Globe, LayoutGrid, Calendar, Users, HeartHandshake, Cloud } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { loadContacts } from "@/app/auth/contacts";
import { getLiveKitNodeUrl, setLiveKitNodeUrl } from "@/app/lib/call-manager";
import SettingsHeaderActions from "./SettingsHeaderActions";

const LANGUAGES = [
  { code: "ar", name: "العربية", flag: "🇸🇦" },
  { code: "bg", name: "Български", flag: "🇧🇬" },
  { code: "cs", name: "Čeština", flag: "🇨🇿" },
  { code: "da", name: "Dansk", flag: "🇩🇰" },
  { code: "de", name: "Deutsch", flag: "🇩🇪" },
  { code: "el", name: "Ελληνικά", flag: "🇬🇷" },
  { code: "en", name: "English", flag: "🇬🇧" },
  { code: "es", name: "Español", flag: "🇪🇸" },
  { code: "et", name: "Eesti", flag: "🇪🇪" },
  { code: "fi", name: "Suomi", flag: "🇫🇮" },
  { code: "fr", name: "Français", flag: "🇫🇷" },
  { code: "hr", name: "Hrvatski", flag: "🇭🇷" },
  { code: "hu", name: "Magyar", flag: "🇭🇺" },
  { code: "it", name: "Italiano", flag: "🇮🇹" },
  { code: "lt", name: "Lietuvių", flag: "🇱🇹" },
  { code: "lv", name: "Latviešu", flag: "🇱🇻" },
  { code: "mt", name: "Malti", flag: "🇲🇹" },
  { code: "nl", name: "Nederlands", flag: "🇳🇱" },
  { code: "no", name: "Norsk", flag: "🇳🇴" },
  { code: "pl", name: "Polski", flag: "🇵🇱" },
  { code: "pt", name: "Português", flag: "🇵🇹" },
  { code: "ro", name: "Română", flag: "🇷🇴" },
  { code: "ru", name: "Русский", flag: "🇷🇺" },
  { code: "sk", name: "Slovenčina", flag: "🇸🇰" },
  { code: "sl", name: "Slovenščina", flag: "🇸🇮" },
  { code: "sv", name: "Svenska", flag: "🇸🇪" },
  { code: "uk", name: "Українська", flag: "🇺🇦" },
];

type IconType = ComponentType<{ size?: number | string }>;

type SectionKey = "start" | "appearance" | "online" | "lang" | null;

type DropdownOption = {
  id: string;
  label: string;
  leading: React.ReactNode;
  disabled?: boolean;
  disabledHint?: string;
};

type SettingsDropdownProps = {
  title: string;
  description?: string;
  options: DropdownOption[];
  currentId: string;
  onChange: (id: string) => void;
  isOpen: boolean;
  onToggle: () => void;
  searchable?: boolean;
};

function SettingsDropdown({
  title,
  description,
  options,
  currentId,
  onChange,
  isOpen,
  onToggle,
  searchable,
}: SettingsDropdownProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastKey = useRef("");
  const lastIndex = useRef(-1);

  useEffect(() => {
    if (isOpen && searchable) {
      lastKey.current = "";
      lastIndex.current = -1;
      setTimeout(() => containerRef.current?.focus(), 50);
    }
  }, [isOpen, searchable]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (!searchable) return;
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const matches = options
      .map((o, i) => ({ o, i }))
      .filter(({ o }) => o.label.toLowerCase().startsWith(key));
    if (matches.length === 0) return;
    e.preventDefault();
    let targetIndex: number;
    if (key === lastKey.current) {
      const currentPos = matches.findIndex(m => m.i === lastIndex.current);
      const next = currentPos === -1 ? 0 : (currentPos + 1) % matches.length;
      targetIndex = matches[next].i;
    } else {
      targetIndex = matches[0].i;
    }
    lastKey.current = key;
    lastIndex.current = targetIndex;
    const buttons = containerRef.current?.querySelectorAll("button");
    buttons?.[targetIndex]?.scrollIntoView({ block: "nearest" });
  }, [options, searchable]);

  const current = options.find(o => o.id === currentId) ?? options[0];

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{title}</h3>
      <div className="relative">
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-between p-4 bg-gray-800/50 rounded-2xl border border-gray-700/50 hover:bg-gray-800 transition-colors"
        >
          <div className="flex items-center gap-3">
            {current.leading}
            <span className="font-medium text-white">{current.label}</span>
          </div>
          <ChevronDown size={18} className={`text-gray-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
        <AnimatePresence>
          {isOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.15 }}
              ref={containerRef}
              tabIndex={searchable ? 0 : undefined}
              onKeyDown={handleKeyDown}
              className="absolute z-50 mt-2 w-full max-h-64 overflow-y-auto bg-gray-800 rounded-2xl border border-gray-700/50 shadow-xl outline-none"
            >
              {options.map(opt => {
                const selected = opt.id === currentId;
                return (
                  <button
                    key={opt.id}
                    onClick={() => {
                      if (opt.disabled) return;
                      onChange(opt.id);
                    }}
                    className={`w-full flex items-center justify-between px-4 py-3 transition-colors border-b border-gray-700/30 last:border-0 ${
                      opt.disabled ? "opacity-40 cursor-not-allowed" :
                      selected ? "bg-blue-900/20" : "hover:bg-gray-700/50"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {opt.leading}
                      <span className={`text-sm font-medium ${selected ? "text-blue-400" : "text-white"}`}>
                        {opt.label}
                      </span>
                      {opt.disabledHint && <span className="text-[10px] text-gray-600 ml-1">{opt.disabledHint}</span>}
                    </div>
                    {selected && (
                      <div className="bg-blue-500 rounded-full p-0.5">
                        <Check size={12} className="text-white" />
                      </div>
                    )}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {description && <p className="text-xs text-gray-500 px-2">{description}</p>}
    </div>
  );
}

function iconBadgeBlue(Icon: IconType) {
  return <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400"><Icon size={18} /></div>;
}
function iconBadgeIndigo(Icon: IconType) {
  return <div className="bg-indigo-500/20 p-2 rounded-lg text-indigo-400"><Icon size={18} /></div>;
}
function iconBadgeAmber(Icon: IconType) {
  return <div className="bg-amber-500/20 p-2 rounded-lg text-amber-400"><Icon size={18} /></div>;
}
function iconBadgeGreen(Icon: IconType) {
  return <div className="bg-green-500/20 p-2 rounded-lg text-green-400"><Icon size={18} /></div>;
}
function iconBadgeGray(Icon: IconType) {
  return <div className="bg-gray-700/50 p-2 rounded-lg text-gray-400"><Icon size={18} /></div>;
}

interface AppSettingsTabProps {
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenSearch?: () => void;
}

export default function AppSettingsTab({ onBack, onOpenProfile, onOpenSearch }: AppSettingsTabProps) {
  const { t, i18n } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [selectedLang, setSelectedLang] = useState(
    () => LANGUAGES.find(l => l.code === localStorage.getItem('aregoland_language')) || LANGUAGES.find(l => l.code === 'de')!
  );
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('aregoland_dark_mode') !== 'false');
  const [livekitNodeUrl, setLivekitNodeUrlState] = useState(() => getLiveKitNodeUrl() ?? '');
  const [showOnlineStatus, setShowOnlineStatus] = useState(() => localStorage.getItem("aregoland_hide_online") === "false");
  const [startScreen, setStartScreen] = useState("dashboard");

  useEffect(() => {
    const savedStartScreen = localStorage.getItem("aregoland_start_screen");
    if (savedStartScreen) {
      const migrationMap: Record<string, string> = {
        community: "spaces",
        chatList: "menschen",
        chats: "menschen",
        people: "menschen",
        contacts: "menschen",
        calls: "menschen",
      };
      const mapped = migrationMap[savedStartScreen] ?? savedStartScreen;
      if (mapped !== savedStartScreen) localStorage.setItem("aregoland_start_screen", mapped);
      setStartScreen(mapped);
    }
  }, []);

  const handleStartScreenChange = (screenId: string) => {
    setStartScreen(screenId);
    localStorage.setItem("aregoland_start_screen", screenId);
  };

  const applyDarkMode = (dark: boolean) => {
    setDarkMode(dark);
    localStorage.setItem('aregoland_dark_mode', String(dark));
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light', !dark);
  };

  const applyOnlineStatus = (visible: boolean) => {
    setShowOnlineStatus(visible);
    localStorage.setItem('aregoland_hide_online', visible ? 'false' : 'true');
    const ws = (window as any).__aregolandWs;
    if (ws && ws.readyState === 1) {
      const contacts = loadContacts();
      ws.send(JSON.stringify({
        type: 'update_presence',
        hideOnlineStatus: !visible,
        watchIds: contacts.map((c: any) => c.aregolandId),
      }));
    }
  };

  const applyLanguage = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    if (!lang) return;
    setSelectedLang(lang);
    i18n.changeLanguage(lang.code);
    localStorage.setItem('aregoland_language', lang.code);
  };

  const startScreenOptions: DropdownOption[] = [
    { id: "dashboard", label: t('settings.dashboardDefault'), leading: iconBadgeBlue(LayoutGrid) },
    { id: "menschen", label: t('dashboard.menschen'), leading: iconBadgeBlue(Users) },
    { id: "calendar", label: t('dashboard.calendar'), leading: iconBadgeBlue(Calendar) },
    { id: "spaces", label: t('dashboard.spacesLabel'), leading: iconBadgeBlue(LayoutGrid) },
    { id: "connect", label: t('dashboard.discover'), leading: iconBadgeBlue(HeartHandshake) },
    { id: "cloud", label: t('dashboard.cloud'), leading: iconBadgeBlue(Cloud) },
    { id: "world", label: t('dashboard.world'), leading: iconBadgeBlue(Globe), disabled: true, disabledHint: "(bald)" },
  ];

  const appearanceOptions: DropdownOption[] = [
    { id: "light", label: t('settings.appearanceLight'), leading: iconBadgeAmber(Sun) },
    { id: "dark", label: t('settings.appearanceDark'), leading: iconBadgeIndigo(Moon) },
  ];

  const onlineOptions: DropdownOption[] = [
    { id: "visible", label: t('settings.onlineVisible'), leading: iconBadgeGreen(Eye) },
    { id: "hidden", label: t('settings.onlineHidden'), leading: iconBadgeGray(EyeOff) },
  ];

  const languageOptions: DropdownOption[] = LANGUAGES.map(l => ({
    id: l.code,
    label: l.name,
    leading: <span className="text-2xl">{l.flag}</span>,
  }));

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold flex-1 truncate">{t('settings.appSettings')}</h1>
        <SettingsHeaderActions onOpenProfile={onOpenProfile} onOpenSearch={onOpenSearch} />
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-6 max-w-lg mx-auto">

          <SettingsDropdown
            title={t('settings.startScreen')}
            description={t('settings.startScreenDesc')}
            options={startScreenOptions}
            currentId={startScreen}
            onChange={(id) => { handleStartScreenChange(id); setOpenSection(null); }}
            isOpen={openSection === 'start'}
            onToggle={() => toggleSection('start')}
            searchable
          />

          <SettingsDropdown
            title={t('settings.appearance')}
            options={appearanceOptions}
            currentId={darkMode ? 'dark' : 'light'}
            onChange={(id) => { applyDarkMode(id === 'dark'); setOpenSection(null); }}
            isOpen={openSection === 'appearance'}
            onToggle={() => toggleSection('appearance')}
          />

          <SettingsDropdown
            title={t('settings.onlineStatus')}
            description={t('settings.showOnlineStatusDesc')}
            options={onlineOptions}
            currentId={showOnlineStatus ? 'visible' : 'hidden'}
            onChange={(id) => { applyOnlineStatus(id === 'visible'); setOpenSection(null); }}
            isOpen={openSection === 'online'}
            onToggle={() => toggleSection('online')}
          />

          <SettingsDropdown
            title={t('settings.language')}
            options={languageOptions}
            currentId={selectedLang.code}
            onChange={(code) => { applyLanguage(code); setOpenSection(null); }}
            isOpen={openSection === 'lang'}
            onToggle={() => toggleSection('lang')}
            searchable
          />

          {/* Erweitert — LiveKit Node-URL */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-gray-500 uppercase tracking-wider px-2">{t('settings.advancedSection')}</h3>
            <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden p-4 space-y-3">
              <div className="flex items-center gap-3">
                <div className="bg-purple-500/20 p-2 rounded-lg text-purple-400">
                  <Globe size={20} />
                </div>
                <div className="flex-1">
                  <span className="font-medium">{t('settings.livekitNodeUrl')}</span>
                  <div className="text-xs text-gray-500">{t('settings.livekitNodeDesc')}</div>
                </div>
              </div>
              <input
                type="url"
                value={livekitNodeUrl}
                onChange={(e) => setLivekitNodeUrlState(e.target.value)}
                onBlur={() => setLiveKitNodeUrl(livekitNodeUrl.trim() || null)}
                placeholder="wss://livekit.example.com"
                className="w-full px-3 py-2 bg-gray-900/50 border border-gray-700/50 rounded-xl text-sm text-white placeholder-gray-600 focus:outline-none focus:border-purple-500/50"
              />
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
