import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from 'react-i18next';
import { ChevronDown, Check, RefreshCw, Download, Info } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { LANGUAGES } from "@/app/lib/languages";
import AppHeader from "../AppHeader";
import Button from "../Button";
import Toggle from "../Toggle";
import SettingsCard from "../SettingsCard";
import {
  isDesktopShell,
  getShellVersion,
  checkForShellUpdate,
  installShellUpdate,
  isAutoCheckEnabled,
  setAutoCheckEnabled,
  isAutoInstallEnabled,
  setAutoInstallEnabled,
  type ShellUpdate,
} from "@/app/lib/desktop-updater";

type SectionKey = "lang" | null;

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

/**
 * Aufgabe 493 — Selbst-Updater der Desktop-Hülle. Rendert NUR in der
 * Aregoland-Desktop-App (Tauri); im Browser/Android gibt der Aufrufer null
 * zurück, bevor diese Komponente überhaupt eingehängt wird.
 */
type CheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: ShellUpdate }
  | { kind: "installing" }
  | { kind: "error" };

function DesktopUpdateSection() {
  const { t } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const [state, setState] = useState<CheckState>({ kind: "idle" });
  const [autoCheck, setAutoCheck] = useState(isAutoCheckEnabled);
  const [autoInstall, setAutoInstall] = useState(isAutoInstallEnabled);

  useEffect(() => {
    let cancelled = false;
    getShellVersion()
      .then(v => { if (!cancelled) setVersion(v); })
      .catch(() => { /* Version optional — Anzeige fällt auf "unbekannt" zurück. */ });
    return () => { cancelled = true; };
  }, []);

  const handleCheck = useCallback(async () => {
    setState({ kind: "checking" });
    try {
      const update = await checkForShellUpdate();
      setState(update ? { kind: "available", update } : { kind: "upToDate" });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  const handleInstall = useCallback(async (update: ShellUpdate) => {
    setState({ kind: "installing" });
    try {
      await installShellUpdate(update); // installiert + startet neu
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  const busy = state.kind === "checking" || state.kind === "installing";

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">
        {t("settings.desktopUpdate.title")}
      </h3>
      <SettingsCard className="space-y-4">
        <p className="text-xs text-fg-muted">{t("settings.desktopUpdate.intro")}</p>

        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{t("settings.desktopUpdate.versionLabel")}</span>
          <span className="text-sm font-semibold text-fg">
            {version ?? t("settings.desktopUpdate.versionUnknown")}
          </span>
        </div>

        {state.kind === "available" ? (
          <Button
            variant="primary"
            block
            onClick={() => handleInstall(state.update)}
            disabled={busy}
            aria-label={t("settings.desktopUpdate.install")}
          >
            <Download size={16} aria-hidden="true" />
            {t("settings.desktopUpdate.install")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            block
            onClick={handleCheck}
            disabled={busy}
            aria-label={t("settings.desktopUpdate.check")}
          >
            <RefreshCw size={16} aria-hidden="true" className={state.kind === "checking" ? "animate-spin" : undefined} />
            {state.kind === "checking" ? t("settings.desktopUpdate.checking") : t("settings.desktopUpdate.check")}
          </Button>
        )}

        <div role="status" aria-live="polite" className="min-h-[1.25rem]">
          {state.kind === "installing" && (
            <p className="text-sm text-fg-muted">{t("settings.desktopUpdate.installing")}</p>
          )}
          {state.kind === "available" && (
            <p className="text-sm font-medium text-accent">
              {t("settings.desktopUpdate.available", { version: state.update.version })}
            </p>
          )}
          {state.kind === "upToDate" && (
            <p className="text-sm text-fg-muted">{t("settings.desktopUpdate.upToDate")}</p>
          )}
          {state.kind === "error" && (
            <p className="text-sm text-warning">{t("settings.desktopUpdate.checkError")}</p>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">{t("settings.desktopUpdate.autoCheck")}</p>
            <p className="text-xs text-fg-muted">{t("settings.desktopUpdate.autoCheckDesc")}</p>
          </div>
          <Toggle
            checked={autoCheck}
            onChange={next => { setAutoCheck(next); setAutoCheckEnabled(next); }}
            aria-label={t("settings.desktopUpdate.autoCheck")}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">{t("settings.desktopUpdate.autoInstall")}</p>
            <p className="text-xs text-fg-muted">{t("settings.desktopUpdate.autoInstallDesc")}</p>
          </div>
          <Toggle
            checked={autoInstall}
            onChange={next => { setAutoInstall(next); setAutoInstallEnabled(next); }}
            aria-label={t("settings.desktopUpdate.autoInstall")}
          />
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-surface-2 p-3">
          <Info size={14} className="text-fg-muted shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-xs text-fg-muted leading-relaxed">{t("settings.desktopUpdate.uacHint")}</p>
        </div>
      </SettingsCard>
    </div>
  );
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

  const applyLanguage = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    if (!lang) return;
    setSelectedLang(lang);
    i18n.changeLanguage(lang.code);
    localStorage.setItem('aregoland_language', lang.code);
  };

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
            title={t('settings.language')}
            options={languageOptions}
            currentId={selectedLang.code}
            onChange={(code) => { applyLanguage(code); setOpenSection(null); }}
            isOpen={openSection === 'lang'}
            onToggle={() => toggleSection('lang')}
            searchable
          />

          {/* Aufgabe 493: Selbst-Updater nur in der Desktop-Hülle (Tauri). */}
          {isDesktopShell() && <DesktopUpdateSection />}

        </div>
      </div>
    </div>
  );
}
