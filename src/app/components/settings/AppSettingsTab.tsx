import { useState, useEffect, useRef, useCallback, type ComponentType } from "react";
import { useTranslation } from 'react-i18next';
import { Moon, Sun, ChevronDown, Check } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { LANGUAGES } from "@/app/lib/languages";
import AppHeader from "../AppHeader";

type IconType = ComponentType<{ size?: number | string }>;

type SectionKey = "appearance" | "lang" | null;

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
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{title}</h3>
      <div className="relative">
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-between p-4 bg-surface-2 rounded-2xl border border-line hover:brightness-110 transition-colors"
        >
          <div className="flex items-center gap-3">
            {current.leading}
            <span className="font-medium text-fg">{current.label}</span>
          </div>
          <ChevronDown size={18} aria-hidden="true" className={`text-fg-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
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
              className="mt-2 w-full max-h-64 overflow-y-auto bg-surface-2 rounded-2xl border border-line shadow-xl outline-none"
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
                    className={`w-full flex items-center justify-between px-4 py-3 transition-colors border-b border-line last:border-0 ${
                      opt.disabled ? "opacity-40 cursor-not-allowed" :
                      selected ? "bg-accent/10" : "hover:brightness-110"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {opt.leading}
                      <span className={`text-sm font-medium ${selected ? "text-accent" : "text-fg"}`}>
                        {opt.label}
                      </span>
                      {opt.disabledHint && <span className="text-[10px] text-fg-muted ms-1">{opt.disabledHint}</span>}
                    </div>
                    {selected && (
                      <div className="bg-accent rounded-full p-0.5">
                        <Check size={12} className="text-accent-fg" aria-hidden="true" />
                      </div>
                    )}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {description && <p className="text-xs text-fg-muted px-2">{description}</p>}
    </div>
  );
}

function iconBadgeIndigo(Icon: IconType) {
  return <div className="bg-icon-indigo-soft p-2 rounded-lg text-icon-indigo"><Icon size={18} /></div>;
}
function iconBadgeAmber(Icon: IconType) {
  return <div className="bg-icon-amber-soft p-2 rounded-lg text-icon-amber"><Icon size={18} /></div>;
}

interface AppSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function AppSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: AppSettingsTabProps) {
  const { t, i18n } = useTranslation();
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  const [selectedLang, setSelectedLang] = useState(
    () => LANGUAGES.find(l => l.code === localStorage.getItem('aregoland_language')) || LANGUAGES.find(l => l.code === 'de')!
  );
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('aregoland_dark_mode') !== 'false');

  const applyDarkMode = (dark: boolean) => {
    setDarkMode(dark);
    localStorage.setItem('aregoland_dark_mode', String(dark));
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light', !dark);
  };

  const applyLanguage = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    if (!lang) return;
    setSelectedLang(lang);
    i18n.changeLanguage(lang.code);
    localStorage.setItem('aregoland_language', lang.code);
  };

  const appearanceOptions: DropdownOption[] = [
    { id: "light", label: t('settings.appearanceLight'), leading: iconBadgeAmber(Sun) },
    { id: "dark", label: t('settings.appearanceDark'), leading: iconBadgeIndigo(Moon) },
  ];

  const languageOptions: DropdownOption[] = LANGUAGES.map(l => ({
    id: l.code,
    label: l.name,
    leading: <span className="text-2xl">{l.flag}</span>,
  }));

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.appSettings')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          <SettingsDropdown
            title={t('settings.appearance')}
            options={appearanceOptions}
            currentId={darkMode ? 'dark' : 'light'}
            onChange={(id) => { applyDarkMode(id === 'dark'); setOpenSection(null); }}
            isOpen={openSection === 'appearance'}
            onToggle={() => toggleSection('appearance')}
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

        </div>
      </div>
    </div>
  );
}
